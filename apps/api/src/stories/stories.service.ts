import { Injectable, NotFoundException } from '@nestjs/common';
import {
  storyCreateSchema,
  storyGenerateSchema,
  storyLoreEntryCreateSchema,
  storyLoreEntryUpdateSchema,
  storyRollbackSchema,
  storyTurnUpdateSchema,
  storyUpdateSchema,
} from '@anime-agent/api-contracts';
import { Prisma } from '@prisma/client';
import {
  storyEvaluationSkill,
  storyGenerationSkill,
  storyPlanningSkill,
  storySummarySkill,
  type StoryEvaluationResult,
  type StoryPlanResult,
} from '../agents/skills';
import { DomainError } from '../common/domain-error';
import { parseInput } from '../common/zod';
import { ModelConfigService } from '../models/model-config.service';
import {
  OpenAiCompatibleProvider,
  type ProviderConfig,
} from '../models/openai-compatible.provider';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { StoryImageStorageService } from './story-image-storage.service';

export interface StoryStreamEvent {
  type: 'meta' | 'chunk' | 'evaluation' | 'done' | 'error';
  data: unknown;
}

type RuntimeConfig = ProviderConfig & { id: string };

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
      where: { ownerId },
      include: {
        character: { select: { id: true, name: true, type: true } },
        modelConfig: { select: { id: true, name: true, modelName: true } },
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
    const character = await this.prisma.character.findFirst({
      where: { id: data.characterId, ownerId, status: 'ACTIVE' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!character?.versions[0]) throw this.notFound('角色不存在。');
    const config = await this.configs.runtime(ownerId, data.modelConfigId);
    return this.prisma.story.create({
      data: {
        ownerId,
        characterId: character.id,
        characterVersionId: character.versions[0].id,
        modelConfigId: config.id,
        title: data.title ?? `${character.name}的故事`,
        premise: data.premise,
        worldSetting: data.worldSetting,
        style: data.style,
      },
      include: {
        character: { select: { id: true, name: true, type: true } },
        modelConfig: { select: { id: true, name: true, modelName: true } },
        turns: true,
        loreEntries: true,
      },
    });
  }

  async get(ownerId: string, id: string) {
    const story = await this.prisma.story.findFirst({
      where: { id, ownerId },
      include: {
        character: true,
        characterVersion: true,
        modelConfig: { select: { id: true, name: true, modelName: true } },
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
    const updated = await this.prisma.storyTurn.update({
      where: { id: turnId },
      data: { content: data.content },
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
    await this.prisma.storyTurn.delete({ where: { id: turnId } });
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
    const removed = await this.prisma.storyTurn.deleteMany({
      where: {
        storyId,
        createdAt: data.inclusive
          ? { gte: turn.createdAt }
          : { gt: turn.createdAt },
      },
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
      const instruction = data.regenerate
        ? previousInput?.content
        : data.instruction;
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
      const created = await this.prisma.$transaction(async (tx) => {
        const inputTurn = data.regenerate
          ? previousInput
          : await tx.storyTurn.create({
              data: { storyId: id, role: 'USER', content: instruction },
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

      emit({
        type: 'meta',
        data: {
          runId,
          skills: [
            'story-summary@1.0.0',
            'story-planning@1.0.0',
            'story-generation@1.0.0',
            'story-evaluation@1.0.0',
          ],
          regenerating: data.regenerate,
          context: {
            summaryTurnCount: context.snapshot.summaryTurnCount,
            loreEntryIds: context.snapshot.loreEntryIds,
            recentTurnIds: context.snapshot.recentTurnIds,
          },
        },
      });

      const planningInput = {
        premise: story.premise,
        worldSetting: story.worldSetting,
        storySummary: summary,
        lorebook: context.lorebook,
        characterManifest: story.characterVersion.manifest,
        recentStory: context.recentStory,
        instruction,
      };
      const planned = await this.provider.complete(
        runtime,
        storyPlanningSkill.buildMessages(planningInput),
        { maxTokens: 900, temperature: 0.2 },
      );
      await this.usage(ownerId, runtime.id, 'INTENT', planned, true);
      let plan: StoryPlanResult;
      try {
        plan = storyPlanningSkill.parse!(planned.content);
      } catch {
        plan = {
          sceneGoal: instruction,
          conflict: '',
          beats: [instruction],
          continuityConstraints: ['承接摘要、世界书和已有剧情，不新增冲突设定'],
          characterGuidance: ['严格遵守角色卡，禁止OOC'],
        };
      }
      await this.prisma.storyGenerationRun.update({
        where: { id: runId },
        data: { plan: this.json(plan) },
      });

      const generationMessages = storyGenerationSkill.buildMessages({
        ...planningInput,
        style: story.style,
        plan,
      });
      const abort = new AbortController();
      let lastCancelCheck = 0;
      const generated = await this.provider.stream(
        runtime,
        generationMessages,
        async (chunk) => {
          if (Date.now() - lastCancelCheck > 500) {
            lastCancelCheck = Date.now();
            if (await this.redis.isCancelled(runId!)) abort.abort();
          }
          emit({ type: 'chunk', data: { content: chunk } });
        },
        abort.signal,
      );
      await this.usage(ownerId, runtime.id, 'GENERATION', generated, true);

      let evaluation: StoryEvaluationResult;
      try {
        const evaluated = await this.provider.complete(
          runtime,
          storyEvaluationSkill.buildMessages({
            characterManifest: story.characterVersion.manifest,
            premise: story.premise,
            recentStory: context.recentStory,
            instruction,
            response: generated.content,
          }),
          { maxTokens: 700, temperature: 0 },
        );
        await this.usage(ownerId, runtime.id, 'EVALUATION', evaluated, true);
        evaluation = storyEvaluationSkill.parse!(evaluated.content);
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

      const metadata = this.json({
        plan,
        evaluation,
        runId,
        skills: [
          'story-summary@1.0.0',
          'story-planning@1.0.0',
          'story-generation@1.0.0',
          'story-evaluation@1.0.0',
        ],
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
                },
              });
        await tx.storyGenerationRun.update({
          where: { id: runId! },
          data: {
            outputTurnId: outputTurn.id,
            status: 'COMPLETED',
            evaluation: this.json(evaluation),
            inputTokens: planned.inputTokens + generated.inputTokens,
            outputTokens: planned.outputTokens + generated.outputTokens,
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

  private buildContext(
    story: Awaited<ReturnType<StoriesService['get']>>,
    history: Awaited<ReturnType<StoriesService['get']>>['turns'],
    instruction: string,
    summary: string | null,
  ) {
    const searchText = `${story.premise}\n${instruction}\n${history
      .slice(-8)
      .map((turn) => turn.content)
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

    const budget = Number(process.env.STORY_CONTEXT_CHAR_BUDGET ?? 36000);
    const fixedSize =
      story.premise.length +
      (story.worldSetting?.length ?? 0) +
      (story.style?.length ?? 0) +
      (summary?.length ?? 0) +
      lorebook.length +
      instruction.length;
    let used = fixedSize;
    const selected: typeof history = [];
    for (const turn of [...history].reverse()) {
      if (selected.length >= 24) break;
      if (used + turn.content.length > budget) continue;
      selected.unshift(turn);
      used += turn.content.length;
    }
    const recentStory = selected
      .map(
        (turn) =>
          `${turn.role === 'USER' ? '用户指令' : '故事正文'}：${turn.content}`,
      )
      .join('\n\n');
    return {
      lorebook,
      recentStory,
      snapshot: {
        schemaVersion: 2,
        skill: 'story-context@1.0.0',
        priorityLayers: [
          'WORLD_BOOK',
          'CHARACTER_MANIFEST',
          'STORY_PREMISE',
          'STORY_SUMMARY',
          'RECENT_TURNS',
        ],
        summary,
        summaryTurnCount: story.summaryTurnCount,
        loreEntryIds,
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
              `${turn.role === 'USER' ? '用户指令' : '故事正文'}：${turn.content}`,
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
    const story = await this.prisma.story.findFirst({ where: { id, ownerId } });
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
