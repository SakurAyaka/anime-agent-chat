import { Injectable, NotFoundException } from '@nestjs/common';
import {
  groupChatCreateSchema,
  groupChatMessageSchema,
  storyParticipantUpdateSchema,
  storyUpdateSchema,
} from '@anime-agent/api-contracts';
import { Prisma } from '@prisma/client';
import {
  characterProposalSkill,
  groupChatSynthesisSkill,
  multiAgentContinuitySkill,
  multiAgentDirectorSkill,
  type CharacterProposalResult,
  type ContinuityCheckResult,
  type MultiAgentDirectorResult,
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

type RuntimeConfig = ProviderConfig & { id: string };

@Injectable()
export class GroupChatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly configs: ModelConfigService,
    private readonly provider: OpenAiCompatibleProvider,
  ) {}

  list(ownerId: string) {
    return this.prisma.story.findMany({
      where: { ownerId, kind: 'GROUP_CHAT' },
      include: {
        participants: {
          orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            character: { select: { id: true, name: true, type: true } },
          },
        },
        turns: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, content: true, role: true, createdAt: true },
        },
        _count: { select: { turns: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async create(ownerId: string, input: unknown) {
    const data = parseInput(groupChatCreateSchema, input);
    const uniqueCharacterIds = new Set(
      data.participants.map((participant) => participant.characterId),
    );
    if (uniqueCharacterIds.size !== data.participants.length)
      throw new DomainError(
        'DUPLICATE_GROUP_PARTICIPANT',
        '同一角色不能重复加入群聊。',
        400,
      );
    const config = await this.configs.runtime(
      ownerId,
      data.modelConfigId,
      'TEXT',
    );
    const participants = await Promise.all(
      data.participants.map(async (item, index) => {
        const character = await this.prisma.character.findFirst({
          where: { id: item.characterId, ownerId, status: 'ACTIVE' },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!character?.versions[0]) throw this.notFound('角色不存在。');
        const participantConfig = item.modelConfigId
          ? await this.configs.runtime(ownerId, item.modelConfigId, 'TEXT')
          : undefined;
        return {
          character,
          version: character.versions[0],
          modelConfigId: participantConfig?.id,
          displayOrder: item.displayOrder || index,
          role: index === 0 ? ('PRIMARY' as const) : ('SUPPORTING' as const),
          knowledgePolicy: item.knowledgePolicy,
        };
      }),
    );
    const id = await this.prisma.$transaction(async (transaction) => {
      const primary = participants[0];
      const group = await transaction.story.create({
        data: {
          ownerId,
          characterId: primary.character.id,
          characterVersionId: primary.version.id,
          modelConfigId: config.id,
          title: data.title ?? '多角色群聊',
          premise: '多角色实时群聊。角色只依据自己的设定与已知信息发言。',
          worldSetting: data.worldSetting,
          style: '角色对白优先，动作说明保持简短。',
          kind: 'GROUP_CHAT',
          speakerPolicy: data.speakerPolicy,
        },
      });
      for (const participant of participants) {
        await transaction.storyParticipant.create({
          data: {
            ownerId,
            storyId: group.id,
            characterId: participant.character.id,
            characterVersionId: participant.version.id,
            modelConfigId: participant.modelConfigId,
            role: participant.role,
            displayOrder: participant.displayOrder,
            knowledgePolicy: this.json(participant.knowledgePolicy),
          },
        });
      }
      const createdParticipants = await transaction.storyParticipant.findMany({
        where: { storyId: group.id },
        select: { id: true },
      });
      const chapter = await transaction.storyChapter.create({
        data: { storyId: group.id, title: '群聊记录', order: 1 },
      });
      await transaction.storyScene.create({
        data: {
          storyId: group.id,
          chapterId: chapter.id,
          title: '当前群聊',
          order: 1,
          participants: createdParticipants.map((item) => item.id),
          state: this.json({}),
        },
      });
      return group.id;
    });
    return this.get(ownerId, id);
  }

  async get(ownerId: string, id: string) {
    const group = await this.prisma.story.findFirst({
      where: { id, ownerId, kind: 'GROUP_CHAT' },
      include: {
        modelConfig: { select: { id: true, name: true, modelName: true } },
        participants: {
          orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            character: true,
            characterVersion: true,
            modelConfig: { select: { id: true, name: true, modelName: true } },
            knowledge: {
              where: { fact: { status: 'ACTIVE' } },
              include: { fact: true },
              orderBy: { updatedAt: 'desc' },
              take: 100,
            },
          },
        },
        turns: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            speakerParticipant: {
              include: { character: { select: { id: true, name: true } } },
            },
          },
        },
        facts: {
          where: { status: 'ACTIVE' },
          orderBy: { updatedAt: 'desc' },
          take: 100,
        },
        relationships: { where: { active: true } },
        chapters: { orderBy: { order: 'asc' } },
        scenes: { orderBy: { order: 'asc' } },
      },
    });
    if (!group) throw this.notFound();
    return group;
  }

  async update(ownerId: string, id: string, input: unknown) {
    const data = parseInput(storyUpdateSchema, input);
    await this.owned(ownerId, id);
    return this.prisma.story.update({
      where: { id },
      data: {
        title: data.title,
        worldSetting: data.worldSetting,
        status: data.status,
        speakerPolicy: data.speakerPolicy,
      },
    });
  }

  async updateParticipant(
    ownerId: string,
    id: string,
    participantId: string,
    input: unknown,
  ) {
    const data = parseInput(storyParticipantUpdateSchema, input);
    await this.owned(ownerId, id);
    const participant = await this.prisma.storyParticipant.findFirst({
      where: { id: participantId, storyId: id, ownerId },
    });
    if (!participant) throw this.notFound('群聊角色不存在。');
    const modelConfigId =
      data.modelConfigId === null
        ? null
        : data.modelConfigId
          ? (await this.configs.runtime(ownerId, data.modelConfigId, 'TEXT')).id
          : undefined;
    return this.prisma.storyParticipant.update({
      where: { id: participantId },
      data: {
        status: data.status,
        displayOrder: data.displayOrder,
        modelConfigId,
        knowledgePolicy: data.knowledgePolicy
          ? this.json(data.knowledgePolicy)
          : undefined,
      },
      include: { character: true },
    });
  }

  async remove(ownerId: string, id: string) {
    await this.owned(ownerId, id);
    await this.prisma.story.delete({ where: { id } });
  }

  async send(ownerId: string, id: string, input: unknown) {
    const data = parseInput(groupChatMessageSchema, input);
    await this.redis.consumeLimit(`group-chat:${ownerId}`, 30, 60);
    const lockKey = `group-chat:${id}`;
    const lockToken = await this.redis.acquireLock(lockKey, 180);
    if (!lockToken)
      throw new DomainError(
        'GROUP_CHAT_GENERATION_IN_PROGRESS',
        '当前群聊正在生成回复。',
        409,
      );
    let runId: string | undefined;
    let inputTurnId: string | undefined;
    const started = Date.now();
    try {
      const group = await this.get(ownerId, id);
      if (group.status !== 'ACTIVE')
        throw new DomainError('GROUP_CHAT_ARCHIVED', '归档群聊不能继续。', 409);
      const active = group.participants.filter(
        (participant) => participant.status === 'ACTIVE',
      );
      if (!active.length)
        throw new DomainError(
          'NO_ACTIVE_PARTICIPANT',
          '群聊中没有可发言角色。',
        );
      const runtime = (await this.configs.runtime(
        ownerId,
        group.modelConfigId,
        'TEXT',
      )) as RuntimeConfig;
      const activeScene = group.scenes.find(
        (scene) => scene.status === 'ACTIVE',
      );
      const activeChapter = group.chapters.find(
        (chapter) => chapter.status === 'ACTIVE',
      );
      const created = await this.prisma.$transaction(async (transaction) => {
        const turn = await transaction.storyTurn.create({
          data: {
            storyId: id,
            role: 'USER',
            content: data.content,
            chapterId: activeChapter?.id,
            sceneId: activeScene?.id,
          },
        });
        const run = await transaction.storyGenerationRun.create({
          data: {
            storyId: id,
            ownerId,
            modelConfigId: runtime.id,
            inputTurnId: turn.id,
            instruction: data.content,
            contextSnapshot: this.json({
              speakerPolicy: group.speakerPolicy,
              recentTurnIds: group.turns.slice(-30).map((item) => item.id),
            }),
          },
        });
        return { turn, run };
      });
      runId = created.run.id;
      inputTurnId = created.turn.id;

      const sharedContext = {
        worldSetting: group.worldSetting,
        recentMessages: group.turns.slice(-30).map((turn) => ({
          role: turn.role,
          speaker: turn.speakerParticipant?.character.name,
          content: turn.content,
        })),
        facts: group.facts,
        relationships: group.relationships,
        userInput: data.content,
      };
      const participantView = active.map((participant) => ({
        id: participant.id,
        name: participant.character.name,
        role: participant.role,
        runtimeState: participant.runtimeState,
      }));
      const { director, selected } = await this.selectSpeakers({
        ownerId,
        group,
        active,
        runtime,
        requestedParticipantIds: data.requestedParticipantIds,
        sharedContext,
      });
      await this.recordStep(
        runId,
        0,
        'DIRECTOR',
        multiAgentDirectorSkill.id,
        director,
      );

      const proposals: CharacterProposalResult[] = [];
      for (let index = 0; index < selected.length; index += 1) {
        const participant = selected[index];
        const participantRuntime = participant.modelConfigId
          ? ((await this.configs.runtime(
              ownerId,
              participant.modelConfigId,
              'TEXT',
            )) as RuntimeConfig)
          : runtime;
        const instruction =
          director.participantInstructions.find(
            (item) => item.participantId === participant.id,
          )?.instruction ?? '根据用户消息自然回应。';
        const call = await this.provider.complete(
          participantRuntime,
          characterProposalSkill.buildMessages({
            participant: {
              id: participant.id,
              name: participant.character.name,
              manifest: participant.characterVersion.manifest,
            },
            privateKnowledge: participant.knowledge.map((item) => item.fact),
            sharedContext,
            directorInstruction: instruction,
          }),
          { maxTokens: 1000, temperature: 0.7 },
        );
        await this.usage(ownerId, participantRuntime.id, 'GENERATION', call);
        const proposal = characterProposalSkill.parse!(call.content);
        proposal.participantId = participant.id;
        proposals.push(proposal);
        await this.recordStep(
          runId,
          index + 1,
          'CHARACTER',
          characterProposalSkill.id,
          proposal,
          participant.id,
          call,
        );
      }

      const continuityCall = await this.provider.complete(
        runtime,
        multiAgentContinuitySkill.buildMessages({
          storyContext: sharedContext,
          proposals,
        }),
        { maxTokens: 800, temperature: 0 },
      );
      await this.usage(ownerId, runtime.id, 'EVALUATION', continuityCall);
      let continuity: ContinuityCheckResult;
      try {
        continuity = multiAgentContinuitySkill.parse!(continuityCall.content);
      } catch {
        continuity = { approved: true, violations: [], repairs: [] };
      }
      const continuityIndex = proposals.length + 1;
      await this.recordStep(
        runId,
        continuityIndex,
        'CONTINUITY',
        multiAgentContinuitySkill.id,
        continuity,
        undefined,
        continuityCall,
      );

      const synthesisCall = await this.provider.complete(
        runtime,
        groupChatSynthesisSkill.buildMessages({
          userInput: data.content,
          participants: participantView,
          proposals,
          continuity,
        }),
        { maxTokens: 1800, temperature: 0.5 },
      );
      await this.usage(ownerId, runtime.id, 'GENERATION', synthesisCall);
      const synthesis = groupChatSynthesisSkill.parse!(synthesisCall.content);
      const selectedIds = new Set(
        selected.map((participant) => participant.id),
      );
      const seen = new Set<string>();
      const messages = synthesis.messages
        .filter(
          (message) =>
            selectedIds.has(message.participantId) &&
            message.content.trim() &&
            !seen.has(message.participantId),
        )
        .map((message) => {
          seen.add(message.participantId);
          return { ...message, content: message.content.trim() };
        });
      if (!messages.length)
        throw new DomainError(
          'EMPTY_GROUP_CHAT_RESPONSE',
          '模型没有返回可用的角色消息。',
          502,
        );
      await this.recordStep(
        runId,
        continuityIndex + 1,
        'NARRATOR',
        groupChatSynthesisSkill.id,
        synthesis,
        undefined,
        synthesisCall,
      );

      const outputTurns = await this.prisma.$transaction(
        async (transaction) => {
          const turns = await Promise.all(
            messages.map((message) =>
              transaction.storyTurn.create({
                data: {
                  storyId: id,
                  role: 'CHARACTER',
                  speakerParticipantId: message.participantId,
                  content: message.content,
                  chapterId: activeChapter?.id,
                  sceneId: activeScene?.id,
                  metadata: this.json({ type: message.type, runId }),
                },
                include: {
                  speakerParticipant: { include: { character: true } },
                },
              }),
            ),
          );
          await transaction.storyGenerationRun.update({
            where: { id: runId! },
            data: {
              outputTurnId: turns[0].id,
              status: 'COMPLETED',
              plan: this.json(director),
              evaluation: this.json(continuity),
              inputTokens:
                continuityCall.inputTokens + synthesisCall.inputTokens,
              outputTokens:
                continuityCall.outputTokens + synthesisCall.outputTokens,
              latencyMs: Date.now() - started,
              completedAt: new Date(),
            },
          });
          await transaction.story.update({
            where: { id },
            data: {
              updatedAt: new Date(),
              ...(group.speakerPolicy === 'ROUND_ROBIN'
                ? { roundRobinCursor: group.roundRobinCursor + 1 }
                : {}),
            },
          });
          return turns;
        },
      );
      return { runId, director, continuity, messages: outputTurns };
    } catch (error) {
      if (inputTurnId)
        await this.prisma.storyTurn.deleteMany({ where: { id: inputTurnId } });
      if (runId)
        await this.prisma.storyGenerationRun.update({
          where: { id: runId },
          data: {
            status: 'FAILED',
            errorCode: this.errorCode(error),
            latencyMs: Date.now() - started,
            completedAt: new Date(),
          },
        });
      throw error;
    } finally {
      await this.redis.releaseLock(lockKey, lockToken);
    }
  }

  private async selectSpeakers(input: {
    ownerId: string;
    group: Awaited<ReturnType<GroupChatsService['get']>>;
    active: Awaited<ReturnType<GroupChatsService['get']>>['participants'];
    runtime: RuntimeConfig;
    requestedParticipantIds: string[];
    sharedContext: unknown;
  }) {
    const activeById = new Map(
      input.active.map((participant) => [participant.id, participant]),
    );
    if (input.requestedParticipantIds.length) {
      const selected = input.requestedParticipantIds.flatMap((id) => {
        const participant = activeById.get(id);
        return participant ? [participant] : [];
      });
      if (selected.length !== new Set(input.requestedParticipantIds).size)
        throw new DomainError(
          'INVALID_GROUP_SPEAKER',
          '指定角色不在当前群聊或不能发言。',
          400,
        );
      return {
        selected: selected.slice(0, 4),
        director: this.manualDirector(selected.slice(0, 4)),
      };
    }
    if (input.group.speakerPolicy === 'USER_SELECTED')
      throw new DomainError(
        'GROUP_SPEAKER_REQUIRED',
        '当前群聊需要先指定发言角色。',
        400,
      );
    if (input.group.speakerPolicy === 'ROUND_ROBIN') {
      const selected = [
        input.active[input.group.roundRobinCursor % input.active.length],
      ];
      return { selected, director: this.manualDirector(selected) };
    }

    let director: MultiAgentDirectorResult;
    let call: ProviderResult | undefined;
    try {
      call = await this.provider.complete(
        input.runtime,
        multiAgentDirectorSkill.buildMessages({
          instruction: '根据最新用户消息选择最适合发言的角色。',
          storyContext: input.sharedContext,
          participants: input.active.map((participant) => ({
            id: participant.id,
            name: participant.character.name,
            role: participant.role,
            runtimeState: participant.runtimeState,
          })),
          mode: 'AUTO',
          requestedParticipantIds: [],
        }),
        { maxTokens: 1000, temperature: 0 },
      );
      await this.usage(input.ownerId, input.runtime.id, 'INTENT', call);
      director = multiAgentDirectorSkill.parse!(call.content);
    } catch {
      director = this.manualDirector(input.active.slice(0, 2));
    }
    const selected = director.selectedParticipantIds
      .flatMap((id) => {
        const participant = activeById.get(id);
        return participant ? [participant] : [];
      })
      .slice(0, 4);
    if (!selected.length) {
      const fallback = input.active.slice(0, 2);
      return { selected: fallback, director: this.manualDirector(fallback) };
    }
    return { selected, director };
  }

  private manualDirector(
    participants: Awaited<ReturnType<GroupChatsService['get']>>['participants'],
  ): MultiAgentDirectorResult {
    return {
      sceneGoal: '回应用户最新消息',
      selectedParticipantIds: participants.map((participant) => participant.id),
      turnOrder: participants.map((participant) => participant.id),
      participantInstructions: participants.map((participant) => ({
        participantId: participant.id,
        instruction: '只依据自己的角色卡和已知信息回应。',
      })),
      continuityConstraints: ['不得读取其他角色私有记忆'],
    };
  }

  private async recordStep(
    runId: string,
    stepIndex: number,
    kind: 'DIRECTOR' | 'CHARACTER' | 'CONTINUITY' | 'NARRATOR',
    skillId: string,
    output: unknown,
    participantId?: string,
    result?: ProviderResult,
  ) {
    return this.prisma.storyAgentStep.create({
      data: {
        runId,
        participantId,
        stepIndex,
        kind,
        skillId,
        skillVersion: '1.0.0',
        status: 'COMPLETED',
        inputSnapshot: this.json({}),
        outputSnapshot: this.json(output),
        inputTokens: result?.inputTokens ?? 0,
        outputTokens: result?.outputTokens ?? 0,
        latencyMs: result?.latencyMs ?? 0,
        completedAt: new Date(),
      },
    });
  }

  private usage(
    userId: string,
    modelConfigId: string,
    usageType: 'INTENT' | 'GENERATION' | 'EVALUATION',
    result: ProviderResult,
  ) {
    return this.configs.recordUsage({
      userId,
      modelConfigId,
      usageType,
      ...result,
      success: true,
    });
  }

  private async owned(ownerId: string, id: string) {
    const group = await this.prisma.story.findFirst({
      where: { id, ownerId, kind: 'GROUP_CHAT' },
    });
    if (!group) throw this.notFound();
    return group;
  }

  private notFound(message = '群聊不存在。') {
    return new NotFoundException({ code: 'GROUP_CHAT_NOT_FOUND', message });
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
