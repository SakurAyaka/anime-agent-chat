import { Injectable, NotFoundException } from '@nestjs/common';
import {
  storyCreateSchema,
  storyGenerateSchema,
  storyLoreEntryCreateSchema,
  storyLoreEntryUpdateSchema,
  storyParticipantInputSchema,
  storyParticipantUpdateSchema,
  storyFactCreateSchema,
  storyFactUpdateSchema,
  participantKnowledgeUpdateSchema,
  storyRollbackSchema,
  storyTurnUpdateSchema,
  storyUpdateSchema,
  storyBranchCreateSchema,
  storyChapterCreateSchema,
  storyChapterUpdateSchema,
  storySceneCreateSchema,
  storySceneUpdateSchema,
  storyPlotThreadCreateSchema,
  storyPlotThreadUpdateSchema,
} from '@anime-agent/api-contracts';
import { Prisma } from '@prisma/client';
import {
  characterProposalSkill,
  multiAgentContinuitySkill,
  multiAgentDirectorSkill,
  narratorSynthesisSkill,
  storyFactProjectionSkill,
  storyEvaluationSkill,
  storyRepairSkill,
  storyGenerationSkill,
  storyPlanningSkill,
  storySummarySkill,
  type CharacterProposalResult,
  type ContinuityCheckResult,
  type MultiAgentDirectorResult,
  type StoryEvaluationResult,
  type StoryPlanResult,
} from '../agents/skills';
import { DomainError } from '../common/domain-error';
import { parseInput } from '../common/zod';
import { ModelConfigService } from '../models/model-config.service';
import {
  OpenAiCompatibleProvider,
  type ProviderConfig,
  type ProviderResult,
} from '../models/openai-compatible.provider';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { StoryImageStorageService } from './story-image-storage.service';

export interface StoryStreamEvent {
  type: 'meta' | 'chunk' | 'repair' | 'evaluation' | 'done' | 'error';
  data: unknown;
}

type RuntimeConfig = ProviderConfig & { id: string };
type StoryPipeline = {
  plan: unknown;
  generated: ProviderResult;
  evaluation: StoryEvaluationResult;
  inputTokens: number;
  outputTokens: number;
};

@Injectable()
export class StoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly configs: ModelConfigService,
    private readonly provider: OpenAiCompatibleProvider,
    private readonly imageStorage: StoryImageStorageService,
  ) {}

  list(ownerId: string) {
    return this.prisma.story.findMany({
      where: { ownerId, kind: 'STORY' },
      include: {
        character: { select: { id: true, name: true, type: true } },
        modelConfig: { select: { id: true, name: true, modelName: true } },
        participants: {
          orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            character: { select: { id: true, name: true, type: true } },
            modelConfig: { select: { id: true, name: true, modelName: true } },
          },
        },
        turns: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, role: true, content: true, updatedAt: true },
        },
        _count: { select: { turns: true, loreEntries: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async create(ownerId: string, input: unknown) {
    const data = parseInput(storyCreateSchema, input);
    const requested = data.participants?.length
      ? data.participants
      : [
          storyParticipantInputSchema.parse({
            characterId: data.characterId,
            role: 'PRIMARY',
            displayOrder: 0,
          }),
        ];
    const primaryIndex = requested.findIndex((item) => item.role === 'PRIMARY');
    const normalized = requested.map((item, index) => ({
      ...item,
      role:
        index === (primaryIndex >= 0 ? primaryIndex : 0)
          ? ('PRIMARY' as const)
          : item.role === 'PRIMARY'
            ? ('SUPPORTING' as const)
            : item.role,
      displayOrder: item.displayOrder || index,
    }));
    const participants = await Promise.all(
      normalized.map(async (item) => {
        const character = await this.prisma.character.findFirst({
          where: { id: item.characterId, ownerId, status: 'ACTIVE' },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!character?.versions[0]) this.notFound('角色不存在。');
        const participantConfig = item.modelConfigId
          ? await this.configs.runtime(ownerId, item.modelConfigId, 'TEXT')
          : undefined;
        return {
          input: item,
          character: character!,
          version: character!.versions[0],
          modelConfigId: participantConfig?.id,
        };
      }),
    );
    const primary = participants.find((item) => item.input.role === 'PRIMARY')!;
    const config = await this.configs.runtime(
      ownerId,
      data.modelConfigId,
      'TEXT',
    );
    const story = await this.prisma.$transaction(async (transaction) => {
      const created = await transaction.story.create({
        data: {
          ownerId,
          characterId: primary.character.id,
          characterVersionId: primary.version.id,
          modelConfigId: config.id,
          title: data.title ?? `${primary.character.name}等人的故事`,
          premise: data.premise,
          worldSetting: data.worldSetting,
          style: data.style,
        },
      });
      await transaction.storyParticipant.createMany({
        data: participants.map((item) => ({
          ownerId,
          storyId: created.id,
          characterId: item.character.id,
          characterVersionId: item.version.id,
          modelConfigId: item.modelConfigId,
          role: item.input.role,
          displayOrder: item.input.displayOrder,
          knowledgePolicy: this.json(item.input.knowledgePolicy),
        })),
      });
      const createdParticipants = await transaction.storyParticipant.findMany({
        where: { storyId: created.id },
        select: { id: true },
      });
      const chapter = await transaction.storyChapter.create({
        data: { storyId: created.id, title: '第一章', order: 1 },
      });
      await transaction.storyScene.create({
        data: {
          storyId: created.id,
          chapterId: chapter.id,
          title: '开场',
          order: 1,
          participants: createdParticipants.map((item) => item.id),
          state: this.json({}),
        },
      });
      return created;
    });
    return this.get(ownerId, story.id);
  }

  async get(ownerId: string, id: string) {
    const story = await this.prisma.story.findFirst({
      where: { id, ownerId, kind: 'STORY' },
      include: {
        character: true,
        characterVersion: true,
        modelConfig: { select: { id: true, name: true, modelName: true } },
        participants: {
          orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            character: true,
            characterVersion: true,
            modelConfig: { select: { id: true, name: true, modelName: true } },
            knowledge: {
              include: { fact: true },
              orderBy: { updatedAt: 'desc' },
              take: 100,
            },
          },
        },
        facts: {
          where: { status: 'ACTIVE' },
          orderBy: [{ manual: 'desc' }, { updatedAt: 'desc' }],
          take: 200,
        },
        relationships: {
          where: { active: true },
          orderBy: { updatedAt: 'desc' },
        },
        turns: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        loreEntries: { orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }] },
        images: {
          orderBy: { createdAt: 'asc' },
          include: {
            modelConfig: {
              select: { id: true, name: true, modelName: true, purpose: true },
            },
          },
        },
        imageTasks: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: { resultImage: true },
        },
        chapters: { orderBy: { order: 'asc' } },
        scenes: { orderBy: { order: 'asc' } },
        plotThreads: {
          orderBy: [
            { status: 'asc' },
            { priority: 'desc' },
            { createdAt: 'asc' },
          ],
        },
        snapshots: { orderBy: { createdAt: 'desc' }, take: 20 },
        parentStory: { select: { id: true, title: true } },
        branches: {
          orderBy: { createdAt: 'desc' },
          select: { id: true, title: true, branchLabel: true, createdAt: true },
        },
        generationRuns: {
          orderBy: { startedAt: 'desc' },
          take: 10,
          select: {
            id: true,
            status: true,
            evaluation: true,
            errorCode: true,
            latencyMs: true,
            startedAt: true,
            completedAt: true,
          },
        },
      },
    });
    if (!story) throw this.notFound();
    return story;
  }

  async update(ownerId: string, id: string, input: unknown) {
    const data = parseInput(storyUpdateSchema, input);
    await this.owned(ownerId, id);
    return this.prisma.story.update({ where: { id }, data });
  }

  async createChapter(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyChapterCreateSchema, input);
    await this.owned(ownerId, storyId);
    const aggregate = await this.prisma.storyChapter.aggregate({
      where: { storyId },
      _max: { order: true },
    });
    return this.prisma.$transaction(async (transaction) => {
      await transaction.storyChapter.updateMany({
        where: { storyId, status: 'ACTIVE' },
        data: { status: 'COMPLETED' },
      });
      return transaction.storyChapter.create({
        data: {
          storyId,
          title: data.title,
          summary: data.summary,
          order: (aggregate._max.order ?? 0) + 1,
        },
      });
    });
  }

  async updateChapter(
    ownerId: string,
    storyId: string,
    chapterId: string,
    input: unknown,
  ) {
    const data = parseInput(storyChapterUpdateSchema, input);
    await this.ownedChapter(ownerId, storyId, chapterId);
    return this.prisma.$transaction(async (transaction) => {
      if (data.status === 'ACTIVE') {
        await transaction.storyChapter.updateMany({
          where: { storyId, id: { not: chapterId }, status: 'ACTIVE' },
          data: { status: 'COMPLETED' },
        });
      }
      return transaction.storyChapter.update({
        where: { id: chapterId },
        data,
      });
    });
  }

  async removeChapter(ownerId: string, storyId: string, chapterId: string) {
    await this.ownedChapter(ownerId, storyId, chapterId);
    await this.prisma.storyChapter.delete({ where: { id: chapterId } });
  }

  async createScene(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storySceneCreateSchema, input);
    await this.owned(ownerId, storyId);
    if (data.chapterId)
      await this.ownedChapter(ownerId, storyId, data.chapterId);
    await this.assertParticipantIds(storyId, data.participants);
    const aggregate = await this.prisma.storyScene.aggregate({
      where: { storyId },
      _max: { order: true },
    });
    return this.prisma.$transaction(async (transaction) => {
      await transaction.storyScene.updateMany({
        where: { storyId, status: 'ACTIVE' },
        data: { status: 'COMPLETED' },
      });
      return transaction.storyScene.create({
        data: {
          storyId,
          chapterId: data.chapterId,
          title: data.title,
          location: data.location,
          timeLabel: data.timeLabel,
          participants: data.participants,
          state: this.json(data.state),
          order: (aggregate._max.order ?? 0) + 1,
        },
      });
    });
  }

  async updateScene(
    ownerId: string,
    storyId: string,
    sceneId: string,
    input: unknown,
  ) {
    const data = parseInput(storySceneUpdateSchema, input);
    await this.ownedScene(ownerId, storyId, sceneId);
    if (data.chapterId)
      await this.ownedChapter(ownerId, storyId, data.chapterId);
    if (data.participants)
      await this.assertParticipantIds(storyId, data.participants);
    return this.prisma.$transaction(async (transaction) => {
      if (data.status === 'ACTIVE') {
        await transaction.storyScene.updateMany({
          where: { storyId, id: { not: sceneId }, status: 'ACTIVE' },
          data: { status: 'COMPLETED' },
        });
      }
      return transaction.storyScene.update({
        where: { id: sceneId },
        data: {
          ...data,
          state: data.state ? this.json(data.state) : undefined,
        },
      });
    });
  }

  async removeScene(ownerId: string, storyId: string, sceneId: string) {
    await this.ownedScene(ownerId, storyId, sceneId);
    await this.prisma.storyScene.delete({ where: { id: sceneId } });
  }

  async createPlotThread(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyPlotThreadCreateSchema, input);
    await this.owned(ownerId, storyId);
    if (data.sceneId) await this.ownedScene(ownerId, storyId, data.sceneId);
    return this.prisma.storyPlotThread.create({
      data: { storyId, ...data },
    });
  }

  async updatePlotThread(
    ownerId: string,
    storyId: string,
    threadId: string,
    input: unknown,
  ) {
    const data = parseInput(storyPlotThreadUpdateSchema, input);
    await this.ownedPlotThread(ownerId, storyId, threadId);
    if (data.sceneId) await this.ownedScene(ownerId, storyId, data.sceneId);
    return this.prisma.storyPlotThread.update({
      where: { id: threadId },
      data,
    });
  }

  async removePlotThread(ownerId: string, storyId: string, threadId: string) {
    await this.ownedPlotThread(ownerId, storyId, threadId);
    await this.prisma.storyPlotThread.delete({ where: { id: threadId } });
  }

  async createSnapshot(
    ownerId: string,
    storyId: string,
    name: string,
    sourceTurnId?: string,
  ) {
    const story = await this.get(ownerId, storyId);
    if (sourceTurnId) await this.ownedTurn(storyId, sourceTurnId);
    return this.prisma.storyStateSnapshot.create({
      data: {
        storyId,
        sourceTurnId,
        name: name.trim().slice(0, 160) || '故事快照',
        state: this.json({
          summary: story.summary,
          chapters: story.chapters,
          scenes: story.scenes,
          plotThreads: story.plotThreads,
          facts: story.facts,
          relationships: story.relationships,
          participants: story.participants.map((participant) => ({
            id: participant.id,
            characterId: participant.characterId,
            role: participant.role,
            status: participant.status,
            runtimeState: participant.runtimeState,
          })),
        }),
      },
    });
  }

  async createBranch(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyBranchCreateSchema, input);
    const source = await this.get(ownerId, storyId);
    if (source.kind !== 'STORY')
      throw new DomainError(
        'INVALID_STORY_KIND',
        '群聊不能创建故事分支。',
        409,
      );
    const branchPoint = data.turnId
      ? source.turns.find((turn) => turn.id === data.turnId)
      : source.turns.at(-1);
    if (data.turnId && !branchPoint) throw this.notFound('分支起点不存在。');
    const cutoff = branchPoint
      ? source.turns.findIndex((turn) => turn.id === branchPoint.id)
      : -1;
    const sourceTurns = cutoff >= 0 ? source.turns.slice(0, cutoff + 1) : [];

    const branchId = await this.prisma.$transaction(async (transaction) => {
      const created = await transaction.story.create({
        data: {
          ownerId,
          characterId: source.characterId,
          characterVersionId: source.characterVersionId,
          modelConfigId: source.modelConfigId,
          title: data.title ?? `${source.title} · 分支`,
          premise: source.premise,
          worldSetting: source.worldSetting,
          style: source.style,
          summary: source.summary,
          summaryTurnCount: Math.min(
            source.summaryTurnCount,
            sourceTurns.length,
          ),
          kind: 'STORY',
          parentStoryId: source.id,
          branchPointTurnId: branchPoint?.id,
          branchLabel: data.branchLabel ?? '历史分支',
        },
      });

      const chapterIds = new Map<string, string>();
      for (const chapter of source.chapters) {
        const copy = await transaction.storyChapter.create({
          data: {
            storyId: created.id,
            title: chapter.title,
            summary: chapter.summary,
            order: chapter.order,
            status: chapter.status,
          },
        });
        chapterIds.set(chapter.id, copy.id);
      }

      const participantIds = new Map<string, string>();
      for (const participant of source.participants) {
        const copy = await transaction.storyParticipant.create({
          data: {
            ownerId,
            storyId: created.id,
            characterId: participant.characterId,
            characterVersionId: participant.characterVersionId,
            modelConfigId: participant.modelConfigId,
            role: participant.role,
            status: participant.status,
            displayOrder: participant.displayOrder,
            knowledgePolicy: this.json(participant.knowledgePolicy),
            runtimeState: this.json(participant.runtimeState),
          },
        });
        participantIds.set(participant.id, copy.id);
      }

      const sceneIds = new Map<string, string>();
      for (const scene of source.scenes) {
        const copy = await transaction.storyScene.create({
          data: {
            storyId: created.id,
            chapterId: scene.chapterId
              ? chapterIds.get(scene.chapterId)
              : undefined,
            title: scene.title,
            location: scene.location,
            timeLabel: scene.timeLabel,
            participants: scene.participants.flatMap((participantId) => {
              const mapped = participantIds.get(participantId);
              return mapped ? [mapped] : [];
            }),
            state: this.json(scene.state),
            order: scene.order,
            status: scene.status,
          },
        });
        sceneIds.set(scene.id, copy.id);
      }

      const loreIds = new Map<string, string>();
      for (const entry of source.loreEntries) {
        const copy = await transaction.storyLoreEntry.create({
          data: {
            storyId: created.id,
            name: entry.name,
            content: entry.content,
            keywords: entry.keywords,
            enabled: entry.enabled,
            priority: entry.priority,
          },
        });
        loreIds.set(entry.id, copy.id);
      }

      const turnIds = new Map<string, string>();
      for (const turn of sourceTurns) {
        const copy = await transaction.storyTurn.create({
          data: {
            storyId: created.id,
            role: turn.role,
            content: turn.content,
            metadata: this.json(turn.metadata),
            speakerParticipantId: turn.speakerParticipantId
              ? participantIds.get(turn.speakerParticipantId)
              : undefined,
            chapterId: turn.chapterId
              ? chapterIds.get(turn.chapterId)
              : undefined,
            sceneId: turn.sceneId ? sceneIds.get(turn.sceneId) : undefined,
          },
        });
        turnIds.set(turn.id, copy.id);
      }

      const factIds = new Map<string, string>();
      for (const fact of source.facts) {
        if (fact.sourceTurnId && !turnIds.has(fact.sourceTurnId)) continue;
        const copy = await transaction.storyFact.create({
          data: {
            ownerId,
            storyId: created.id,
            participantId: fact.participantId
              ? participantIds.get(fact.participantId)
              : undefined,
            scope: fact.scope,
            subject: fact.subject,
            predicate: fact.predicate,
            content: fact.content,
            attributes: this.json(fact.attributes),
            status: fact.status,
            confidence: fact.confidence,
            manual: fact.manual,
            sourceTurnId: fact.sourceTurnId
              ? turnIds.get(fact.sourceTurnId)
              : undefined,
            sourceLoreEntryId: fact.sourceLoreEntryId
              ? loreIds.get(fact.sourceLoreEntryId)
              : undefined,
          },
        });
        factIds.set(fact.id, copy.id);
      }

      for (const participant of source.participants) {
        const participantId = participantIds.get(participant.id)!;
        for (const knowledge of participant.knowledge) {
          const factId = factIds.get(knowledge.factId);
          if (!factId) continue;
          await transaction.storyParticipantKnowledge.create({
            data: {
              participantId,
              factId,
              state: knowledge.state,
              confidence: knowledge.confidence,
              learnedTurnId: knowledge.learnedTurnId
                ? turnIds.get(knowledge.learnedTurnId)
                : undefined,
            },
          });
        }
      }

      for (const relationship of source.relationships) {
        const from = participantIds.get(relationship.fromParticipantId);
        const to = participantIds.get(relationship.toParticipantId);
        if (!from || !to) continue;
        await transaction.storyRelationship.create({
          data: {
            storyId: created.id,
            fromParticipantId: from,
            toParticipantId: to,
            label: relationship.label,
            state: this.json(relationship.state),
            sourceTurnId: relationship.sourceTurnId
              ? turnIds.get(relationship.sourceTurnId)
              : undefined,
            active: relationship.active,
          },
        });
      }

      for (const thread of source.plotThreads) {
        await transaction.storyPlotThread.create({
          data: {
            storyId: created.id,
            sceneId: thread.sceneId ? sceneIds.get(thread.sceneId) : undefined,
            title: thread.title,
            description: thread.description,
            status: thread.status,
            priority: thread.priority,
            resolution: thread.resolution,
          },
        });
      }

      await transaction.storyStateSnapshot.create({
        data: {
          storyId: created.id,
          name: data.branchLabel ?? '分支起点',
          state: this.json({
            parentStoryId: source.id,
            branchPointTurnId: branchPoint?.id,
            copiedTurnCount: sourceTurns.length,
            chapterIds: [...chapterIds.values()],
            sceneIds: [...sceneIds.values()],
            factIds: [...factIds.values()],
          }),
        },
      });
      return created.id;
    });
    return this.get(ownerId, branchId);
  }

  async addParticipant(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyParticipantInputSchema, input);
    await this.owned(ownerId, storyId);
    const character = await this.prisma.character.findFirst({
      where: { id: data.characterId, ownerId, status: 'ACTIVE' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!character?.versions[0]) throw this.notFound('角色不存在。');
    const config = data.modelConfigId
      ? await this.configs.runtime(ownerId, data.modelConfigId, 'TEXT')
      : undefined;
    const participant = await this.prisma.$transaction(async (transaction) => {
      if (data.role === 'PRIMARY') {
        await transaction.storyParticipant.updateMany({
          where: { storyId, role: 'PRIMARY' },
          data: { role: 'SUPPORTING' },
        });
        await transaction.story.update({
          where: { id: storyId },
          data: {
            characterId: character.id,
            characterVersionId: character.versions[0].id,
          },
        });
      }
      return transaction.storyParticipant.create({
        data: {
          ownerId,
          storyId,
          characterId: character.id,
          characterVersionId: character.versions[0].id,
          modelConfigId: config?.id,
          role: data.role,
          displayOrder: data.displayOrder,
          knowledgePolicy: this.json(data.knowledgePolicy),
        },
        include: { character: true, characterVersion: true, modelConfig: true },
      });
    });
    return participant;
  }

  async updateParticipant(
    ownerId: string,
    storyId: string,
    participantId: string,
    input: unknown,
  ) {
    const data = parseInput(storyParticipantUpdateSchema, input);
    await this.owned(ownerId, storyId);
    const participant = await this.prisma.storyParticipant.findFirst({
      where: { id: participantId, storyId, ownerId },
      include: { character: true },
    });
    if (!participant) throw this.notFound('故事角色不存在。');
    const modelConfigId =
      data.modelConfigId === null
        ? null
        : data.modelConfigId
          ? (await this.configs.runtime(ownerId, data.modelConfigId, 'TEXT')).id
          : undefined;
    return this.prisma.$transaction(async (transaction) => {
      if (data.role === 'PRIMARY') {
        await transaction.storyParticipant.updateMany({
          where: { storyId, role: 'PRIMARY', id: { not: participantId } },
          data: { role: 'SUPPORTING' },
        });
        await transaction.story.update({
          where: { id: storyId },
          data: {
            characterId: participant.characterId,
            characterVersionId: participant.characterVersionId,
          },
        });
      }
      if (participant.role === 'PRIMARY' && data.status === 'LEFT') {
        throw new DomainError(
          'PRIMARY_PARTICIPANT_REQUIRED',
          '请先将另一名角色设为主角。',
          409,
        );
      }
      return transaction.storyParticipant.update({
        where: { id: participantId },
        data: {
          ...data,
          modelConfigId,
          ...(data.knowledgePolicy
            ? { knowledgePolicy: this.json(data.knowledgePolicy) }
            : {}),
        } as Prisma.StoryParticipantUncheckedUpdateInput,
        include: { character: true, characterVersion: true, modelConfig: true },
      });
    });
  }

  async removeParticipant(
    ownerId: string,
    storyId: string,
    participantId: string,
  ) {
    await this.owned(ownerId, storyId);
    const participant = await this.prisma.storyParticipant.findFirst({
      where: { id: participantId, storyId, ownerId },
    });
    if (!participant) throw this.notFound('故事角色不存在。');
    const remaining = await this.prisma.storyParticipant.findMany({
      where: { storyId, ownerId, id: { not: participantId }, status: 'ACTIVE' },
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (!remaining.length) {
      throw new DomainError(
        'STORY_PARTICIPANT_REQUIRED',
        '故事至少需要保留一名角色。',
        409,
      );
    }
    await this.prisma.$transaction(async (transaction) => {
      if (participant.role === 'PRIMARY') {
        const next = remaining[0];
        await transaction.storyParticipant.update({
          where: { id: next.id },
          data: { role: 'PRIMARY' },
        });
        await transaction.story.update({
          where: { id: storyId },
          data: {
            characterId: next.characterId,
            characterVersionId: next.characterVersionId,
          },
        });
      }
      await transaction.storyParticipant.delete({
        where: { id: participantId },
      });
    });
  }

  async listFacts(ownerId: string, storyId: string) {
    await this.owned(ownerId, storyId);
    return this.prisma.storyFact.findMany({
      where: { storyId, ownerId, status: 'ACTIVE' },
      include: { participant: { include: { character: true } } },
      orderBy: [{ manual: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async createFact(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyFactCreateSchema, input);
    await this.owned(ownerId, storyId);
    if (data.participantId) {
      const participant = await this.prisma.storyParticipant.findFirst({
        where: { id: data.participantId, storyId, ownerId },
      });
      if (!participant) throw this.notFound('故事角色不存在。');
    }
    return this.prisma.storyFact.create({
      data: {
        ownerId,
        storyId,
        participantId: data.participantId,
        scope: data.scope,
        subject: data.subject,
        predicate: data.predicate,
        content: data.content,
        attributes: this.json(data.attributes),
        manual: true,
        confidence: 1,
      },
    });
  }

  async updateFact(
    ownerId: string,
    storyId: string,
    factId: string,
    input: unknown,
  ) {
    const data = parseInput(storyFactUpdateSchema, input);
    await this.owned(ownerId, storyId);
    const fact = await this.prisma.storyFact.findFirst({
      where: { id: factId, storyId, ownerId },
    });
    if (!fact) throw this.notFound('故事事实不存在。');
    if (data.participantId) {
      const participant = await this.prisma.storyParticipant.findFirst({
        where: { id: data.participantId, storyId, ownerId },
      });
      if (!participant) throw this.notFound('故事角色不存在。');
    }
    return this.prisma.storyFact.update({
      where: { id: factId },
      data: {
        ...data,
        ...(data.attributes ? { attributes: this.json(data.attributes) } : {}),
        invalidatedAt: data.status === 'INVALIDATED' ? new Date() : undefined,
      } as Prisma.StoryFactUncheckedUpdateInput,
    });
  }

  async removeFact(ownerId: string, storyId: string, factId: string) {
    await this.owned(ownerId, storyId);
    const fact = await this.prisma.storyFact.findFirst({
      where: { id: factId, storyId, ownerId },
    });
    if (!fact) throw this.notFound('故事事实不存在。');
    await this.prisma.storyFact.delete({ where: { id: factId } });
  }

  async setParticipantKnowledge(
    ownerId: string,
    storyId: string,
    participantId: string,
    factId: string,
    input: unknown,
  ) {
    const data = parseInput(participantKnowledgeUpdateSchema, input);
    await this.owned(ownerId, storyId);
    const [participant, fact] = await Promise.all([
      this.prisma.storyParticipant.findFirst({
        where: { id: participantId, storyId, ownerId },
      }),
      this.prisma.storyFact.findFirst({
        where: { id: factId, storyId, ownerId, status: 'ACTIVE' },
      }),
    ]);
    if (!participant || !fact) throw this.notFound('角色或事实不存在。');
    return this.prisma.storyParticipantKnowledge.upsert({
      where: { participantId_factId: { participantId, factId } },
      create: { participantId, factId, ...data },
      update: data,
    });
  }
  async createLore(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyLoreEntryCreateSchema, input);
    await this.owned(ownerId, storyId);
    return this.prisma.storyLoreEntry.create({
      data: { storyId, ...data },
    });
  }

  async updateLore(
    ownerId: string,
    storyId: string,
    entryId: string,
    input: unknown,
  ) {
    const data = parseInput(storyLoreEntryUpdateSchema, input);
    await this.owned(ownerId, storyId);
    await this.ownedLore(storyId, entryId);
    return this.prisma.storyLoreEntry.update({
      where: { id: entryId },
      data,
    });
  }

  async removeLore(
    ownerId: string,
    storyId: string,
    entryId: string,
  ): Promise<void> {
    await this.owned(ownerId, storyId);
    await this.ownedLore(storyId, entryId);
    await this.prisma.storyLoreEntry.delete({ where: { id: entryId } });
  }

  async updateTurn(
    ownerId: string,
    storyId: string,
    turnId: string,
    input: unknown,
  ) {
    const data = parseInput(storyTurnUpdateSchema, input);
    await this.owned(ownerId, storyId);
    await this.ownedTurn(storyId, turnId);
    const updated = await this.prisma.$transaction(async (transaction) => {
      await transaction.agentMemory.deleteMany({
        where: { sourceStoryTurnId: turnId },
      });
      await transaction.storyFact.deleteMany({
        where: { sourceTurnId: turnId, manual: false },
      });
      await transaction.storyRelationship.deleteMany({
        where: { sourceTurnId: turnId },
      });
      return transaction.storyTurn.update({
        where: { id: turnId },
        data: { content: data.content },
      });
    });
    await this.invalidateSummary(storyId);
    return updated;
  }

  async removeTurn(
    ownerId: string,
    storyId: string,
    turnId: string,
  ): Promise<void> {
    await this.owned(ownerId, storyId);
    await this.ownedTurn(storyId, turnId);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.storyRelationship.deleteMany({
        where: { sourceTurnId: turnId },
      });
      await transaction.storyTurn.delete({ where: { id: turnId } });
    });
    await this.invalidateSummary(storyId);
  }

  async rollback(
    ownerId: string,
    storyId: string,
    turnId: string,
    input: unknown,
  ) {
    const data = parseInput(storyRollbackSchema, input);
    await this.owned(ownerId, storyId);
    const turn = await this.ownedTurn(storyId, turnId);
    const turnFilter = {
      storyId,
      createdAt: data.inclusive
        ? { gte: turn.createdAt }
        : { gt: turn.createdAt },
    };
    const removed = await this.prisma.$transaction(async (transaction) => {
      const removedTurns = await transaction.storyTurn.findMany({
        where: turnFilter,
        select: { id: true },
      });
      const removedIds = removedTurns.map((item) => item.id);
      if (removedIds.length) {
        await transaction.storyRelationship.deleteMany({
          where: { sourceTurnId: { in: removedIds } },
        });
      }
      return transaction.storyTurn.deleteMany({ where: turnFilter });
    });
    await this.invalidateSummary(storyId);
    return { removed: removed.count, inclusive: data.inclusive };
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.owned(ownerId, id);
    const images = await this.prisma.storyImage.findMany({
      where: { storyId: id, ownerId },
      select: {
        id: true,
        fileName: true,
        referenceImageUrl: true,
        referenceSourceUrl: true,
      },
    });
    const imageMarkers = images.flatMap((image) =>
      [
        image.id,
        image.fileName,
        image.referenceImageUrl,
        image.referenceSourceUrl,
      ].filter((value): value is string => Boolean(value)),
    );
    await this.prisma.$transaction(async (transaction) => {
      if (imageMarkers.length) {
        await transaction.agentMemory.deleteMany({
          where: {
            ownerId,
            OR: imageMarkers.map((marker) => ({
              content: { contains: marker },
            })),
          },
        });
      }
      await transaction.story.delete({ where: { id } });
    });
    await Promise.all(
      images.map((image) => this.imageStorage.remove(image.fileName)),
    );
  }

  async cancel(ownerId: string, id: string) {
    await this.owned(ownerId, id);
    const run = await this.prisma.storyGenerationRun.findFirst({
      where: { storyId: id, ownerId, status: 'RUNNING' },
      orderBy: { startedAt: 'desc' },
    });
    if (!run) return { cancelled: false };
    await this.redis.setCancellation(run.id);
    return { cancelled: true, runId: run.id };
  }

  async generate(
    ownerId: string,
    id: string,
    input: unknown,
    emit: (event: StoryStreamEvent) => void,
  ) {
    const data = parseInput(storyGenerateSchema, input);
    await this.redis.consumeLimit(`story:${ownerId}`, 20, 60);
    await this.assertDailyBudget(ownerId);
    if (data.clientRequestId) {
      const duplicate = await this.prisma.storyGenerationRun.findFirst({
        where: { storyId: id, clientRequestId: data.clientRequestId },
      });
      if (duplicate)
        throw new DomainError(
          'DUPLICATE_STORY_REQUEST',
          '该故事生成请求已经提交。',
          409,
        );
    }

    const lockKey = `story:${id}`;
    const lockToken = await this.redis.acquireLock(lockKey, 360);
    if (!lockToken)
      throw new DomainError(
        'STORY_GENERATION_IN_PROGRESS',
        '当前故事正在生成，请等待完成或先停止。',
        409,
      );

    let runId: string | undefined;
    let createdInputTurnId: string | undefined;
    const started = Date.now();
    try {
      const story = await this.get(ownerId, id);
      if (story.status !== 'ACTIVE')
        throw new DomainError('STORY_ARCHIVED', '归档故事不能继续生成。', 409);

      const lastNarrator = [...story.turns]
        .reverse()
        .find((turn) => turn.role === 'NARRATOR');
      const history =
        data.regenerate && lastNarrator
          ? story.turns.filter((turn) => turn.id !== lastNarrator.id)
          : story.turns;
      const previousInput = [...history]
        .reverse()
        .find((turn) => turn.role === 'USER');
      const rawInstruction = data.regenerate
        ? previousInput?.content
        : data.instruction;
      const instruction = this.storyTextOnly(rawInstruction);
      if (!instruction)
        throw new DomainError(
          'STORY_INSTRUCTION_REQUIRED',
          '当前没有可重新生成的故事段落。',
          400,
        );

      const runtime = (await this.configs.runtime(
        ownerId,
        story.modelConfigId,
      )) as RuntimeConfig;
      const summary = await this.refreshSummaryIfNeeded(
        ownerId,
        story,
        runtime,
      );
      const context = this.buildContext(story, history, instruction, summary);
      const activeChapter = story.chapters.find(
        (chapter) => chapter.status === 'ACTIVE',
      );
      const activeScene = story.scenes.find(
        (scene) => scene.status === 'ACTIVE',
      );
      const created = await this.prisma.$transaction(async (tx) => {
        const inputTurn = data.regenerate
          ? previousInput
          : await tx.storyTurn.create({
              data: {
                storyId: id,
                role: 'USER',
                content: instruction,
                chapterId: activeChapter?.id,
                sceneId: activeScene?.id,
              },
            });
        const run = await tx.storyGenerationRun.create({
          data: {
            storyId: id,
            ownerId,
            modelConfigId: runtime.id,
            clientRequestId: data.clientRequestId,
            inputTurnId: inputTurn?.id,
            instruction,
            contextSnapshot: this.json(context.snapshot),
          },
        });
        await tx.story.update({
          where: { id },
          data: { updatedAt: new Date() },
        });
        return { inputTurn, run };
      });
      runId = created.run.id;
      if (!data.regenerate) createdInputTurnId = created.inputTurn?.id;

      const activeParticipants = story.participants.filter(
        (participant) => participant.status === 'ACTIVE',
      );
      const multiAgent = activeParticipants.length > 1;
      const skills = multiAgent
        ? [
            `${multiAgentDirectorSkill.id}@${multiAgentDirectorSkill.version}`,
            `${characterProposalSkill.id}@${characterProposalSkill.version}`,
            `${multiAgentContinuitySkill.id}@${multiAgentContinuitySkill.version}`,
            `${narratorSynthesisSkill.id}@${narratorSynthesisSkill.version}`,
            `${storyEvaluationSkill.id}@${storyEvaluationSkill.version}`,
            `${storyRepairSkill.id}@${storyRepairSkill.version}`,
            `${storyFactProjectionSkill.id}@${storyFactProjectionSkill.version}`,
          ]
        : [
            `${storySummarySkill.id}@${storySummarySkill.version}`,
            `${storyPlanningSkill.id}@${storyPlanningSkill.version}`,
            `${storyGenerationSkill.id}@${storyGenerationSkill.version}`,
            `${storyEvaluationSkill.id}@${storyEvaluationSkill.version}`,
            `${storyRepairSkill.id}@${storyRepairSkill.version}`,
          ];
      emit({
        type: 'meta',
        data: {
          runId,
          skills,
          mode: multiAgent ? 'MULTI_AGENT' : 'SINGLE_AGENT',
          regenerating: data.regenerate,
          participants: activeParticipants.map((participant) => ({
            id: participant.id,
            characterId: participant.characterId,
            name: participant.character.name,
            role: participant.role,
          })),
          context: {
            summaryTurnCount: context.snapshot.summaryTurnCount,
            loreEntryIds: context.snapshot.loreEntryIds,
            recentTurnIds: context.snapshot.recentTurnIds,
          },
        },
      });

      let pipeline: StoryPipeline = multiAgent
        ? await this.runMultiAgentPipeline({
            ownerId,
            runId,
            story,
            runtime,
            context,
            instruction,
            mode: data.mode,
            requestedParticipantIds: data.requestedParticipantIds,
            emit,
          })
        : await this.runSingleAgentPipeline({
            ownerId,
            story,
            runtime,
            context,
            instruction,
            emit,
            runId,
          });
      pipeline = await this.repairStoryIfNeeded({
        ownerId,
        runId,
        story,
        runtime,
        context,
        instruction,
        pipeline,
        emit,
      });
      const { plan, generated, evaluation } = pipeline;
      await this.prisma.storyGenerationRun.update({
        where: { id: runId },
        data: { plan: this.json(plan) },
      });

      const metadata = this.json({
        plan,
        evaluation,
        runId,
        skills,
      });
      const completed = await this.prisma.$transaction(async (tx) => {
        const outputTurn =
          data.regenerate && lastNarrator
            ? await tx.storyTurn.update({
                where: { id: lastNarrator.id },
                data: { content: generated.content, metadata },
              })
            : await tx.storyTurn.create({
                data: {
                  storyId: id,
                  role: 'NARRATOR',
                  content: generated.content,
                  metadata,
                  chapterId: activeChapter?.id,
                  sceneId: activeScene?.id,
                },
              });
        await tx.storyGenerationRun.update({
          where: { id: runId! },
          data: {
            outputTurnId: outputTurn.id,
            status: 'COMPLETED',
            evaluation: this.json(evaluation),
            inputTokens: pipeline.inputTokens,
            outputTokens: pipeline.outputTokens,
            latencyMs: Date.now() - started,
            completedAt: new Date(),
          },
        });
        await tx.story.update({
          where: { id },
          data: { updatedAt: new Date() },
        });
        return outputTurn;
      });
      if (multiAgent) {
        await this.projectStoryFacts({
          ownerId,
          runId,
          story,
          outputTurnId: completed.id,
          output: generated.content,
          runtime,
        });
      }
      emit({ type: 'evaluation', data: evaluation });
      emit({ type: 'done', data: { runId, turnId: completed.id } });
    } catch (error) {
      const cancelled = runId ? await this.redis.isCancelled(runId) : false;
      if (createdInputTurnId) {
        await this.prisma.storyTurn.deleteMany({
          where: { id: createdInputTurnId, storyId: id },
        });
      }
      if (runId) {
        await this.prisma.storyGenerationRun.update({
          where: { id: runId },
          data: {
            status: cancelled ? 'CANCELLED' : 'FAILED',
            errorCode: this.errorCode(error),
            latencyMs: Date.now() - started,
            completedAt: new Date(),
          },
        });
      }
      if (cancelled)
        throw new DomainError('STORY_CANCELLED', '故事生成已停止。', 409);
      throw error;
    } finally {
      if (runId) await this.redis.clearCancellation(runId);
      await this.redis.releaseLock(lockKey, lockToken);
    }
  }

  private async repairStoryIfNeeded(input: {
    ownerId: string;
    runId: string;
    story: Awaited<ReturnType<StoriesService['get']>>;
    runtime: RuntimeConfig;
    context: ReturnType<StoriesService['buildContext']>;
    instruction: string;
    pipeline: StoryPipeline;
    emit: (event: StoryStreamEvent) => void;
  }) {
    const evaluation = input.pipeline.evaluation;
    const shouldRepair =
      evaluation.overall > 0 &&
      (evaluation.overall < 85 ||
        evaluation.personaConsistency < 90 ||
        evaluation.plotLogic < 85 ||
        evaluation.continuity < 85 ||
        evaluation.violations.length > 0);
    if (!shouldRepair) return input.pipeline;

    try {
      const repairInput = {
        characterManifests: input.story.participants.map(
          (participant) => participant.characterVersion.manifest,
        ),
        premise: this.storyTextOnly(input.story.premise),
        recentStory: input.context.recentStory,
        instruction: input.instruction,
        response: input.pipeline.generated.content,
        evaluation,
      };
      const repaired = await this.provider.complete(
        input.runtime,
        storyRepairSkill.buildMessages(repairInput),
        { maxTokens: 2600, temperature: 0.2 },
      );
      const content = storyRepairSkill.parse!(repaired.content).trim();
      if (!content) return input.pipeline;
      await this.usage(
        input.ownerId,
        input.runtime.id,
        'GENERATION',
        repaired,
        true,
      );
      await this.recordStoryStep({
        runId: input.runId,
        stepIndex: 90,
        kind: 'REPAIR',
        skillId: storyRepairSkill.id,
        skillVersion: storyRepairSkill.version,
        input: repairInput,
        output: { content },
        result: repaired,
      });

      const confirmInput = {
        characterManifest: input.story.participants.map(
          (participant) => participant.characterVersion.manifest,
        ),
        premise: this.storyTextOnly(input.story.premise),
        recentStory: input.context.recentStory,
        instruction: input.instruction,
        response: content,
      };
      const confirmed = await this.provider.complete(
        input.runtime,
        storyEvaluationSkill.buildMessages(confirmInput),
        { maxTokens: 700, temperature: 0 },
      );
      const confirmedEvaluation = storyEvaluationSkill.parse!(
        confirmed.content,
      );
      await this.usage(
        input.ownerId,
        input.runtime.id,
        'EVALUATION',
        confirmed,
        true,
      );
      await this.recordStoryStep({
        runId: input.runId,
        stepIndex: 91,
        kind: 'EVALUATION',
        skillId: storyEvaluationSkill.id,
        skillVersion: storyEvaluationSkill.version,
        input: confirmInput,
        output: { ...confirmedEvaluation, confirmationAfterRepair: true },
        result: confirmed,
      });
      input.emit({ type: 'repair', data: { content, repaired: true } });
      return {
        ...input.pipeline,
        generated: { ...repaired, content },
        evaluation: confirmedEvaluation,
        inputTokens:
          input.pipeline.inputTokens +
          repaired.inputTokens +
          confirmed.inputTokens,
        outputTokens:
          input.pipeline.outputTokens +
          repaired.outputTokens +
          confirmed.outputTokens,
      };
    } catch (error) {
      await this.prisma.storyAgentStep.create({
        data: {
          runId: input.runId,
          stepIndex: 90,
          kind: 'REPAIR',
          skillId: storyRepairSkill.id,
          skillVersion: storyRepairSkill.version,
          status: 'FAILED',
          inputSnapshot: this.json({ evaluation }),
          outputSnapshot: this.json({ keptOriginal: true }),
          errorCode: this.errorCode(error),
          latencyMs: 0,
          completedAt: new Date(),
        },
      });
      return input.pipeline;
    }
  }

  private async runSingleAgentPipeline(input: {
    ownerId: string;
    runId: string;
    story: Awaited<ReturnType<StoriesService['get']>>;
    runtime: RuntimeConfig;
    context: ReturnType<StoriesService['buildContext']>;
    instruction: string;
    emit: (event: StoryStreamEvent) => void;
  }) {
    const planningInput = {
      premise: this.storyTextOnly(input.story.premise),
      worldSetting: this.storyTextOnly(input.story.worldSetting),
      storySummary: this.storyTextOnly(input.story.summary),
      lorebook: input.context.lorebook,
      factbook: input.context.factbook,
      characterManifest: input.story.characterVersion.manifest,
      recentStory: input.context.recentStory,
      instruction: input.instruction,
    };
    const planned = await this.provider.complete(
      input.runtime,
      storyPlanningSkill.buildMessages(planningInput),
      { maxTokens: 900, temperature: 0.2 },
    );
    await this.usage(input.ownerId, input.runtime.id, 'INTENT', planned, true);
    let plan: StoryPlanResult;
    try {
      plan = storyPlanningSkill.parse!(planned.content);
    } catch {
      plan = {
        sceneGoal: input.instruction,
        conflict: '',
        beats: [input.instruction],
        continuityConstraints: ['承接世界书、事实账本、摘要和已有剧情'],
        characterGuidance: ['严格遵守角色卡，禁止OOC'],
      };
    }
    await this.recordStoryStep({
      runId: input.runId,
      stepIndex: 0,
      kind: 'DIRECTOR',
      skillId: storyPlanningSkill.id,
      skillVersion: storyPlanningSkill.version,
      input: planningInput,
      output: plan,
      result: planned,
    });

    const abort = new AbortController();
    let lastCancelCheck = 0;
    const generated = await this.provider.stream(
      input.runtime,
      storyGenerationSkill.buildMessages({
        ...planningInput,
        style: input.story.style,
        plan,
      }),
      async (chunk) => {
        if (Date.now() - lastCancelCheck > 500) {
          lastCancelCheck = Date.now();
          if (await this.redis.isCancelled(input.runId)) abort.abort();
        }
        input.emit({ type: 'chunk', data: { content: chunk } });
      },
      abort.signal,
    );
    await this.usage(
      input.ownerId,
      input.runtime.id,
      'GENERATION',
      generated,
      true,
    );
    await this.recordStoryStep({
      runId: input.runId,
      stepIndex: 1,
      kind: 'NARRATOR',
      skillId: storyGenerationSkill.id,
      skillVersion: storyGenerationSkill.version,
      input: { plan },
      output: { content: generated.content },
      result: generated,
    });

    let evaluation: StoryEvaluationResult;
    let evaluated: ProviderResult | undefined;
    try {
      evaluated = await this.provider.complete(
        input.runtime,
        storyEvaluationSkill.buildMessages({
          characterManifest: input.story.characterVersion.manifest,
          premise: this.storyTextOnly(input.story.premise),
          recentStory: input.context.recentStory,
          instruction: input.instruction,
          response: generated.content,
        }),
        { maxTokens: 700, temperature: 0 },
      );
      await this.usage(
        input.ownerId,
        input.runtime.id,
        'EVALUATION',
        evaluated,
        true,
      );
      evaluation = storyEvaluationSkill.parse!(evaluated.content);
      await this.recordStoryStep({
        runId: input.runId,
        stepIndex: 2,
        kind: 'EVALUATION',
        skillId: storyEvaluationSkill.id,
        skillVersion: storyEvaluationSkill.version,
        input: { response: generated.content },
        output: evaluation,
        result: evaluated,
      });
    } catch {
      evaluation = {
        overall: 0,
        personaConsistency: 0,
        plotLogic: 0,
        continuity: 0,
        proseQuality: 0,
        violations: [],
        note: '评估模型未返回有效结构，正文已保留。',
      };
    }
    return {
      plan,
      generated,
      evaluation,
      inputTokens:
        planned.inputTokens +
        generated.inputTokens +
        (evaluated?.inputTokens ?? 0),
      outputTokens:
        planned.outputTokens +
        generated.outputTokens +
        (evaluated?.outputTokens ?? 0),
    };
  }

  private async runMultiAgentPipeline(input: {
    ownerId: string;
    runId: string;
    story: Awaited<ReturnType<StoriesService['get']>>;
    runtime: RuntimeConfig;
    context: ReturnType<StoriesService['buildContext']>;
    instruction: string;
    mode: 'AUTO' | 'MANUAL';
    requestedParticipantIds: string[];
    emit: (event: StoryStreamEvent) => void;
  }) {
    const active = input.story.participants.filter(
      (participant) => participant.status === 'ACTIVE',
    );
    const participantView = active.map((participant) => ({
      id: participant.id,
      role: participant.role,
      name: participant.character.name,
      manifest: participant.characterVersion.manifest,
      knowledgePolicy: participant.knowledgePolicy,
      runtimeState: participant.runtimeState,
    }));
    const storyContext = {
      premise: this.storyTextOnly(input.story.premise),
      worldSetting: this.storyTextOnly(input.story.worldSetting),
      lorebook: input.context.lorebook,
      factbook: input.context.factbook,
      summary: this.storyTextOnly(input.story.summary),
      recentStory: input.context.recentStory,
      relationships: input.story.relationships,
      instruction: input.instruction,
    };
    const directorInput = {
      instruction: input.instruction,
      storyContext,
      participants: participantView,
      mode: input.mode,
      requestedParticipantIds: input.requestedParticipantIds,
    };
    const directed = await this.provider.complete(
      input.runtime,
      multiAgentDirectorSkill.buildMessages(directorInput),
      { maxTokens: 1200, temperature: 0.2 },
    );
    await this.usage(input.ownerId, input.runtime.id, 'INTENT', directed, true);
    const allowed = new Set(active.map((participant) => participant.id));
    const manualIds = input.requestedParticipantIds.filter((id) =>
      allowed.has(id),
    );
    let directorPlan: MultiAgentDirectorResult;
    try {
      directorPlan = multiAgentDirectorSkill.parse!(directed.content);
    } catch {
      directorPlan = {
        sceneGoal: input.instruction,
        selectedParticipantIds: [],
        turnOrder: [],
        participantInstructions: [],
        continuityConstraints: [],
      };
    }
    const selectedIds = [
      ...new Set(
        (input.mode === 'MANUAL' && manualIds.length
          ? manualIds
          : directorPlan.selectedParticipantIds
        ).filter((id) => allowed.has(id)),
      ),
    ].slice(0, 4);
    if (!selectedIds.length) {
      selectedIds.push(
        active.find((participant) => participant.role === 'PRIMARY')?.id ??
          active[0].id,
      );
    }
    directorPlan = {
      ...directorPlan,
      selectedParticipantIds: selectedIds,
      turnOrder: directorPlan.turnOrder.filter((id) =>
        selectedIds.includes(id),
      ),
      participantInstructions: directorPlan.participantInstructions.filter(
        (item) => selectedIds.includes(item.participantId),
      ),
    };
    await this.recordStoryStep({
      runId: input.runId,
      stepIndex: 0,
      kind: 'DIRECTOR',
      skillId: multiAgentDirectorSkill.id,
      skillVersion: multiAgentDirectorSkill.version,
      input: directorInput,
      output: directorPlan,
      result: directed,
    });

    let inputTokens = directed.inputTokens;
    let outputTokens = directed.outputTokens;
    let stepIndex = 1;
    const proposals: CharacterProposalResult[] = [];
    for (const participantId of selectedIds) {
      const participant = active.find((item) => item.id === participantId)!;
      const knownFacts = [
        ...input.story.facts.filter(
          (fact) => fact.manual || fact.participantId === participant.id,
        ),
        ...participant.knowledge.map((knowledge) => ({
          ...knowledge.fact,
          knowledgeState: knowledge.state,
        })),
      ];
      const proposalInput = {
        participant: {
          id: participant.id,
          role: participant.role,
          name: participant.character.name,
          manifest: participant.characterVersion.manifest,
          runtimeState: participant.runtimeState,
        },
        privateKnowledge: knownFacts,
        sharedContext: storyContext,
        directorInstruction:
          directorPlan.participantInstructions.find(
            (item) => item.participantId === participant.id,
          )?.instruction ?? directorPlan.sceneGoal,
      };
      const participantRuntime = participant.modelConfigId
        ? ((await this.configs.runtime(
            input.ownerId,
            participant.modelConfigId,
            'TEXT',
          )) as RuntimeConfig)
        : input.runtime;
      const proposed = await this.provider.complete(
        participantRuntime,
        characterProposalSkill.buildMessages(proposalInput),
        { maxTokens: 900, temperature: 0.7 },
      );
      await this.usage(
        input.ownerId,
        participantRuntime.id,
        'GENERATION',
        proposed,
        true,
      );
      let proposal: CharacterProposalResult;
      try {
        proposal = characterProposalSkill.parse!(proposed.content);
      } catch {
        proposal = {
          participantId: participant.id,
          intent: directorPlan.sceneGoal,
          action: proposed.content,
          dialogue: '',
          knowledgeFactIds: [],
        };
      }
      proposal.participantId = participant.id;
      proposal.knowledgeFactIds = proposal.knowledgeFactIds.filter((factId) =>
        knownFacts.some((fact) => fact.id === factId),
      );
      proposals.push(proposal);
      await this.recordStoryStep({
        runId: input.runId,
        participantId: participant.id,
        stepIndex,
        kind: 'CHARACTER',
        skillId: characterProposalSkill.id,
        skillVersion: characterProposalSkill.version,
        input: proposalInput,
        output: proposal,
        result: proposed,
      });
      stepIndex += 1;
      inputTokens += proposed.inputTokens;
      outputTokens += proposed.outputTokens;
    }

    const checked = await this.provider.complete(
      input.runtime,
      multiAgentContinuitySkill.buildMessages({ storyContext, proposals }),
      { maxTokens: 900, temperature: 0 },
    );
    await this.usage(
      input.ownerId,
      input.runtime.id,
      'EVALUATION',
      checked,
      true,
    );
    let continuity: ContinuityCheckResult;
    try {
      continuity = multiAgentContinuitySkill.parse!(checked.content);
    } catch {
      continuity = { approved: true, violations: [], repairs: [] };
    }
    await this.recordStoryStep({
      runId: input.runId,
      stepIndex,
      kind: 'CONTINUITY',
      skillId: multiAgentContinuitySkill.id,
      skillVersion: multiAgentContinuitySkill.version,
      input: { storyContext, proposals },
      output: continuity,
      result: checked,
    });
    stepIndex += 1;
    inputTokens += checked.inputTokens;
    outputTokens += checked.outputTokens;

    const abort = new AbortController();
    let lastCancelCheck = 0;
    const generated = await this.provider.stream(
      input.runtime,
      narratorSynthesisSkill.buildMessages({
        storyContext,
        directorPlan,
        proposals,
        continuity,
        style: input.story.style,
      }),
      async (chunk) => {
        if (Date.now() - lastCancelCheck > 500) {
          lastCancelCheck = Date.now();
          if (await this.redis.isCancelled(input.runId)) abort.abort();
        }
        input.emit({ type: 'chunk', data: { content: chunk } });
      },
      abort.signal,
    );
    await this.usage(
      input.ownerId,
      input.runtime.id,
      'GENERATION',
      generated,
      true,
    );
    await this.recordStoryStep({
      runId: input.runId,
      stepIndex,
      kind: 'NARRATOR',
      skillId: narratorSynthesisSkill.id,
      skillVersion: narratorSynthesisSkill.version,
      input: { directorPlan, proposals, continuity },
      output: { content: generated.content },
      result: generated,
    });
    stepIndex += 1;
    inputTokens += generated.inputTokens;
    outputTokens += generated.outputTokens;

    let evaluation: StoryEvaluationResult;
    let evaluated: ProviderResult | undefined;
    try {
      evaluated = await this.provider.complete(
        input.runtime,
        storyEvaluationSkill.buildMessages({
          characterManifest: participantView.map((item) => item.manifest),
          premise: this.storyTextOnly(input.story.premise),
          recentStory: input.context.recentStory,
          instruction: input.instruction,
          response: generated.content,
        }),
        { maxTokens: 800, temperature: 0 },
      );
      await this.usage(
        input.ownerId,
        input.runtime.id,
        'EVALUATION',
        evaluated,
        true,
      );
      evaluation = storyEvaluationSkill.parse!(evaluated.content);
      await this.recordStoryStep({
        runId: input.runId,
        stepIndex,
        kind: 'EVALUATION',
        skillId: storyEvaluationSkill.id,
        skillVersion: storyEvaluationSkill.version,
        input: { response: generated.content },
        output: evaluation,
        result: evaluated,
      });
      inputTokens += evaluated.inputTokens;
      outputTokens += evaluated.outputTokens;
    } catch {
      evaluation = {
        overall: 0,
        personaConsistency: 0,
        plotLogic: 0,
        continuity: 0,
        proseQuality: 0,
        violations: [],
        note: '评估模型未返回有效结构，正文已保留。',
      };
    }
    return {
      plan: { ...directorPlan, proposals, continuity },
      generated,
      evaluation,
      inputTokens,
      outputTokens,
    };
  }

  private async recordStoryStep(input: {
    runId: string;
    participantId?: string;
    stepIndex: number;
    kind: Prisma.StoryAgentStepUncheckedCreateInput['kind'];
    skillId: string;
    skillVersion: string;
    input: unknown;
    output: unknown;
    result: ProviderResult;
  }) {
    await this.prisma.storyAgentStep.create({
      data: {
        runId: input.runId,
        participantId: input.participantId,
        stepIndex: input.stepIndex,
        kind: input.kind,
        skillId: input.skillId,
        skillVersion: input.skillVersion,
        status: 'COMPLETED',
        inputSnapshot: this.json(input.input),
        outputSnapshot: this.json(input.output),
        inputTokens: input.result.inputTokens,
        outputTokens: input.result.outputTokens,
        latencyMs: input.result.latencyMs,
        completedAt: new Date(),
      },
    });
  }

  private async projectStoryFacts(input: {
    ownerId: string;
    runId: string;
    story: Awaited<ReturnType<StoriesService['get']>>;
    outputTurnId: string;
    output: string;
    runtime: RuntimeConfig;
  }) {
    const step = await this.prisma.storyAgentStep.aggregate({
      where: { runId: input.runId },
      _max: { stepIndex: true },
    });
    const stepIndex = (step._max.stepIndex ?? -1) + 1;
    const projectionInput = {
      participants: input.story.participants.map((participant) => ({
        id: participant.id,
        name: participant.character.name,
      })),
      previousFacts: input.story.facts,
      outputTurn: input.output,
    };
    let call: ProviderResult | undefined;
    try {
      call = await this.provider.complete(
        input.runtime,
        storyFactProjectionSkill.buildMessages(projectionInput),
        { maxTokens: 1400, temperature: 0 },
      );
      await this.usage(input.ownerId, input.runtime.id, 'MEMORY', call, true);
      const projection = storyFactProjectionSkill.parse!(call.content);
      const participantIds = new Set(
        input.story.participants.map((participant) => participant.id),
      );
      await this.prisma.$transaction(async (transaction) => {
        await transaction.storyFact.deleteMany({
          where: { sourceTurnId: input.outputTurnId, manual: false },
        });
        for (const candidate of projection.facts.slice(0, 30)) {
          const participantId =
            candidate.participantId &&
            participantIds.has(candidate.participantId)
              ? candidate.participantId
              : undefined;
          const fact = await transaction.storyFact.create({
            data: {
              ownerId: input.ownerId,
              storyId: input.story.id,
              participantId,
              scope: candidate.scope,
              subject: candidate.subject.slice(0, 160),
              predicate: candidate.predicate.slice(0, 160),
              content: candidate.content.slice(0, 5000),
              sourceTurnId: input.outputTurnId,
              confidence: 0.8,
            },
          });
          const knownBy = [
            ...new Set(
              candidate.knownByParticipantIds.filter((id) =>
                participantIds.has(id),
              ),
            ),
          ];
          if (knownBy.length) {
            await transaction.storyParticipantKnowledge.createMany({
              data: knownBy.map((knownParticipantId) => ({
                participantId: knownParticipantId,
                factId: fact.id,
                state: 'KNOWN' as const,
                learnedTurnId: input.outputTurnId,
                confidence: 0.8,
              })),
              skipDuplicates: true,
            });
          }
        }
        for (const relationship of projection.relationships.slice(0, 20)) {
          if (
            !participantIds.has(relationship.fromParticipantId) ||
            !participantIds.has(relationship.toParticipantId) ||
            relationship.fromParticipantId === relationship.toParticipantId
          ) {
            continue;
          }
          await transaction.storyRelationship.upsert({
            where: {
              storyId_fromParticipantId_toParticipantId_label: {
                storyId: input.story.id,
                fromParticipantId: relationship.fromParticipantId,
                toParticipantId: relationship.toParticipantId,
                label: relationship.label.slice(0, 120),
              },
            },
            create: {
              storyId: input.story.id,
              fromParticipantId: relationship.fromParticipantId,
              toParticipantId: relationship.toParticipantId,
              label: relationship.label.slice(0, 120),
              state: this.json(relationship.state),
              sourceTurnId: input.outputTurnId,
            },
            update: {
              state: this.json(relationship.state),
              sourceTurnId: input.outputTurnId,
              active: true,
            },
          });
        }
      });
      await this.recordStoryStep({
        runId: input.runId,
        stepIndex,
        kind: 'MEMORY',
        skillId: storyFactProjectionSkill.id,
        skillVersion: storyFactProjectionSkill.version,
        input: projectionInput,
        output: projection,
        result: call,
      });
    } catch (error) {
      await this.prisma.storyAgentStep.create({
        data: {
          runId: input.runId,
          stepIndex,
          kind: 'MEMORY',
          skillId: storyFactProjectionSkill.id,
          skillVersion: storyFactProjectionSkill.version,
          status: 'FAILED',
          inputSnapshot: this.json(projectionInput),
          outputSnapshot: this.json({}),
          errorCode: this.errorCode(error),
          latencyMs: call?.latencyMs ?? 0,
          completedAt: new Date(),
        },
      });
    }
  }
  private buildContext(
    story: Awaited<ReturnType<StoriesService['get']>>,
    history: Awaited<ReturnType<StoriesService['get']>>['turns'],
    instruction: string,
    summary: string | null,
  ) {
    const searchText = `${story.premise}\n${instruction}\n${history
      .slice(-8)
      .map((turn) => this.storyTextOnly(turn.content))
      .join('\n')}`.toLowerCase();
    const activeLore = story.loreEntries
      .filter(
        (entry) =>
          entry.enabled &&
          (!entry.keywords.length ||
            entry.keywords.some((keyword) =>
              searchText.includes(keyword.toLowerCase()),
            )),
      )
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          b.updatedAt.getTime() - a.updatedAt.getTime(),
      );
    let lorebook = '';
    const loreEntryIds: string[] = [];
    for (const entry of activeLore) {
      const block = `[${entry.name}] ${entry.content}`;
      if (lorebook.length + block.length > 10000) continue;
      lorebook += `${lorebook ? '\n' : ''}${block}`;
      loreEntryIds.push(entry.id);
    }

    const activeScene = story.scenes.find((scene) => scene.status === 'ACTIVE');
    const activeThreads = story.plotThreads.filter(
      (thread) => thread.status === 'OPEN' || thread.status === 'PAUSED',
    );
    let factbook = activeScene
      ? `[CURRENT_SCENE] ${activeScene.title}；地点：${activeScene.location ?? '未指定'}；时间：${activeScene.timeLabel ?? '未指定'}；状态：${JSON.stringify(activeScene.state)}`
      : '';
    for (const thread of activeThreads) {
      const block = `[PLOT_${thread.status}] ${thread.title}：${thread.description}`;
      if (factbook.length + block.length > 8000) break;
      factbook += `${factbook ? '\n' : ''}${block}`;
    }
    const factIds: string[] = [];
    for (const fact of story.facts) {
      const block = `[${fact.scope}] ${fact.subject} ${fact.predicate}：${fact.content}`;
      if (factbook.length + block.length > 8000) continue;
      factbook += `${factbook ? '\n' : ''}${block}`;
      factIds.push(fact.id);
    }

    const budget = Number(process.env.STORY_CONTEXT_CHAR_BUDGET ?? 36000);
    const fixedSize =
      story.premise.length +
      (story.worldSetting?.length ?? 0) +
      (story.style?.length ?? 0) +
      (summary?.length ?? 0) +
      lorebook.length +
      factbook.length +
      instruction.length;
    let used = fixedSize;
    const selected: typeof history = [];
    for (const turn of [...history].reverse()) {
      if (selected.length >= 24) break;
      if (used + this.storyTextOnly(turn.content).length > budget) continue;
      selected.unshift(turn);
      used += turn.content.length;
    }
    const recentStory = selected
      .map(
        (turn) =>
          `${turn.role === 'USER' ? '用户指令' : '故事正文'}：${this.storyTextOnly(turn.content)}`,
      )
      .join('\n\n');
    return {
      lorebook,
      factbook,
      recentStory,
      snapshot: {
        schemaVersion: 2,
        skill: 'story-context@1.0.0',
        priorityLayers: [
          'WORLD_BOOK',
          'CHARACTER_MANIFEST',
          'CURRENT_SCENE',
          'PLOT_THREADS',
          'STORY_FACTS',
          'STORY_PREMISE',
          'STORY_SUMMARY',
          'RECENT_TURNS',
        ],
        summary,
        summaryTurnCount: story.summaryTurnCount,
        loreEntryIds,
        factIds,
        activeSceneId: activeScene?.id,
        activePlotThreadIds: activeThreads.map((thread) => thread.id),
        recentTurnIds: selected.map((turn) => turn.id),
        budget,
        usedCharacters: used,
      },
    };
  }

  private async refreshSummaryIfNeeded(
    ownerId: string,
    story: Awaited<ReturnType<StoriesService['get']>>,
    runtime: RuntimeConfig,
  ) {
    const keepRecent = 8;
    const cutoff = Math.max(0, story.turns.length - keepRecent);
    if (cutoff <= story.summaryTurnCount + 6) return story.summary;
    const pending = story.turns.slice(story.summaryTurnCount, cutoff);
    const call = await this.provider.complete(
      runtime,
      storySummarySkill.buildMessages({
        previousSummary: story.summary,
        turns: pending
          .map(
            (turn) =>
              `${turn.role === 'USER' ? '用户指令' : '故事正文'}：${this.storyTextOnly(turn.content)}`,
          )
          .join('\n\n'),
      }),
      { maxTokens: 1400, temperature: 0 },
    );
    await this.usage(ownerId, runtime.id, 'MEMORY', call, true);
    let summary = call.content;
    try {
      const parsed = storySummarySkill.parse!(call.content);
      summary = `${parsed.summary}\n稳定事实：${parsed.stableFacts.join('；')}`;
    } catch {
      summary = call.content.slice(0, 12000);
    }
    await this.prisma.story.update({
      where: { id: story.id },
      data: { summary, summaryTurnCount: cutoff },
    });
    story.summary = summary;
    story.summaryTurnCount = cutoff;
    return summary;
  }

  private storyTextOnly(value: string | null | undefined) {
    if (!value) return '';
    return value
      .replace(
        /!\[[^\]]*\]\(\s*(?:data:image\/[^)\s]+|https?:\/\/[^)\s]+|\/api\/v1\/stories\/[^)\s]+\/images\/[^)\s]+)[^)]*\)/gi,
        '[插图已省略]',
      )
      .replace(
        /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\r\n]+/gi,
        '[图片数据已省略]',
      )
      .replace(
        /\/api\/v1\/stories\/[^\s)]+\/images\/[^\s)]+(?:\/content)?/gi,
        '[图片链接已省略]',
      )
      .replace(
        /https?:\/\/[^\s)]+\.(?:png|jpe?g|webp|gif|bmp)(?:\?[^\s)]*)?/gi,
        '[图片链接已省略]',
      );
  }

  private async assertDailyBudget(ownerId: string) {
    const setting = await this.prisma.instanceSetting.findUnique({
      where: { id: 'default' },
    });
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const usage = await this.prisma.modelUsageRecord.aggregate({
      where: { userId: ownerId, createdAt: { gte: start } },
      _sum: { inputTokens: true, outputTokens: true },
    });
    const total =
      (usage._sum.inputTokens ?? 0) + (usage._sum.outputTokens ?? 0);
    if (total >= (setting?.dailyTokenLimit ?? 200000))
      throw new DomainError(
        'DAILY_TOKEN_LIMIT',
        '今日模型Token额度已用完。',
        429,
      );
  }

  private usage(
    userId: string,
    modelConfigId: string,
    usageType: 'INTENT' | 'GENERATION' | 'EVALUATION' | 'MEMORY',
    metrics: { latencyMs: number; inputTokens: number; outputTokens: number },
    success: boolean,
  ) {
    return this.configs.recordUsage({
      userId,
      modelConfigId,
      usageType,
      ...metrics,
      success,
    });
  }

  private invalidateSummary(storyId: string) {
    return this.prisma.story.update({
      where: { id: storyId },
      data: { summary: null, summaryTurnCount: 0, updatedAt: new Date() },
    });
  }

  private async owned(ownerId: string, id: string) {
    const story = await this.prisma.story.findFirst({
      where: { id, ownerId, kind: 'STORY' },
    });
    if (!story) throw this.notFound();
    return story;
  }

  private async ownedTurn(storyId: string, turnId: string) {
    const turn = await this.prisma.storyTurn.findFirst({
      where: { id: turnId, storyId },
    });
    if (!turn) throw this.notFound('故事段落不存在。');
    return turn;
  }

  private async ownedLore(storyId: string, entryId: string) {
    const entry = await this.prisma.storyLoreEntry.findFirst({
      where: { id: entryId, storyId },
    });
    if (!entry) throw this.notFound('世界书条目不存在。');
    return entry;
  }

  private async ownedChapter(
    ownerId: string,
    storyId: string,
    chapterId: string,
  ) {
    const chapter = await this.prisma.storyChapter.findFirst({
      where: {
        id: chapterId,
        storyId,
        story: { ownerId, kind: 'STORY' },
      },
    });
    if (!chapter) throw this.notFound('章节不存在。');
    return chapter;
  }

  private async ownedScene(ownerId: string, storyId: string, sceneId: string) {
    const scene = await this.prisma.storyScene.findFirst({
      where: {
        id: sceneId,
        storyId,
        story: { ownerId, kind: 'STORY' },
      },
    });
    if (!scene) throw this.notFound('场景不存在。');
    return scene;
  }

  private async ownedPlotThread(
    ownerId: string,
    storyId: string,
    threadId: string,
  ) {
    const thread = await this.prisma.storyPlotThread.findFirst({
      where: {
        id: threadId,
        storyId,
        story: { ownerId, kind: 'STORY' },
      },
    });
    if (!thread) throw this.notFound('剧情线不存在。');
    return thread;
  }

  private async assertParticipantIds(storyId: string, ids: string[]) {
    if (!ids.length) return;
    const unique = [...new Set(ids)];
    const count = await this.prisma.storyParticipant.count({
      where: { storyId, id: { in: unique } },
    });
    if (count !== unique.length) throw this.notFound('场景包含无效角色。');
  }

  private notFound(message = '故事不存在。') {
    return new NotFoundException({ code: 'STORY_NOT_FOUND', message });
  }

  private errorCode(error: unknown) {
    if (error instanceof DomainError) {
      const response = error.getResponse();
      if (typeof response === 'object' && response && 'code' in response)
        return String(response.code);
    }
    return error instanceof Error ? error.name : 'UNKNOWN_ERROR';
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
