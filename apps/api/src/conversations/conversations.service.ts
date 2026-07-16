import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  chatMessageSchema,
  conversationCreateSchema,
  conversationUpdateSchema,
} from '@anime-agent/api-contracts';
import { Prisma } from '@prisma/client';
import { DomainError } from '../common/domain-error';
import { parseInput } from '../common/zod';
import { ModelConfigService } from '../models/model-config.service';
import { OpenAiCompatibleProvider } from '../models/openai-compatible.provider';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { MemoriesService } from '../memories/memories.service';
import {
  characterResponseSkill,
  consistencyEvaluationSkill,
  responseRepairSkill,
  intentAnalysisSkill,
  type EvaluationResult,
  type IntentResult,
} from '../agents/skills';
import { ContextBuilderService } from './context-builder.service';

export interface StreamEvent {
  type: 'meta' | 'chunk' | 'repair' | 'evaluation' | 'done' | 'error';
  data: unknown;
}

@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly configs: ModelConfigService,
    private readonly provider: OpenAiCompatibleProvider,
    private readonly contextBuilder: ContextBuilderService,
    private readonly memories: MemoriesService,
  ) {}

  list(ownerId: string) {
    return this.prisma.conversation.findMany({
      where: { ownerId },
      include: {
        character: { select: { id: true, name: true, type: true } },
        modelConfig: { select: { id: true, name: true, modelName: true } },
        messages: {
          where: { status: 'COMPLETED' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { content: true, role: true, createdAt: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async create(ownerId: string, input: unknown) {
    const data = parseInput(conversationCreateSchema, input);
    const character = await this.prisma.character.findFirst({
      where: { id: data.characterId, ownerId, status: 'ACTIVE' },
      include: {
        versions: { orderBy: { version: 'desc' }, take: 1 },
      },
    });
    if (!character || !character.versions[0])
      throw this.notFound('角色不存在。');
    const config = await this.configs.runtime(ownerId, data.modelConfigId);
    return this.prisma.conversation.create({
      data: {
        ownerId,
        characterId: character.id,
        characterVersionId: character.versions[0].id,
        modelConfigId: config.id,
        title: data.title ?? `与${character.name}的对话`,
      },
      include: {
        character: { select: { id: true, name: true, type: true } },
        modelConfig: { select: { id: true, name: true, modelName: true } },
      },
    });
  }

  async get(ownerId: string, id: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id, ownerId },
      include: {
        character: true,
        characterVersion: true,
        modelConfig: {
          select: { id: true, name: true, modelName: true, status: true },
        },
        messages: { orderBy: { createdAt: 'asc' } },
        generationRuns: {
          orderBy: { startedAt: 'desc' },
          take: 10,
          include: { traces: { orderBy: { createdAt: 'asc' } } },
        },
      },
    });
    if (!conversation) throw this.notFound();
    return conversation;
  }

  async update(ownerId: string, id: string, input: unknown) {
    const data = parseInput(conversationUpdateSchema, input);
    await this.owned(ownerId, id);
    return this.prisma.conversation.update({ where: { id }, data });
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.owned(ownerId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.agentMemory.deleteMany({ where: { conversationId: id } });
      await tx.generationRun.deleteMany({ where: { conversationId: id } });
      await tx.conversation.delete({ where: { id } });
    });
  }

  async cancel(ownerId: string, id: string) {
    await this.owned(ownerId, id);
    const run = await this.prisma.generationRun.findFirst({
      where: { conversationId: id, userId: ownerId, status: 'RUNNING' },
      orderBy: { startedAt: 'desc' },
    });
    if (!run) return { cancelled: false };
    await this.redis.setCancellation(run.id);
    return { cancelled: true, runId: run.id };
  }

  async streamMessage(
    ownerId: string,
    conversationId: string,
    input: unknown,
    emit: (event: StreamEvent) => void,
  ) {
    const data = parseInput(chatMessageSchema, input);
    await this.redis.consumeLimit(`chat:${ownerId}`, 30, 60);
    await this.assertDailyBudget(ownerId);
    const lockKey = `conversation:${conversationId}`;
    const lockToken = await this.redis.acquireLock(lockKey, 360);
    if (!lockToken)
      throw new DomainError(
        'GENERATION_IN_PROGRESS',
        '当前会话正在生成回复。',
        409,
      );

    let runId: string | undefined;
    let assistantMessageId: string | undefined;
    const started = Date.now();
    try {
      const conversation = await this.owned(ownerId, conversationId);
      if (conversation.status !== 'ACTIVE')
        throw new DomainError(
          'CONVERSATION_ARCHIVED',
          '归档会话不能继续发送消息。',
        );
      const duplicate = await this.prisma.message.findFirst({
        where: { conversationId, clientRequestId: data.clientRequestId },
      });
      if (duplicate)
        throw new DomainError('DUPLICATE_MESSAGE', '该消息已经提交。', 409);

      const runtime = await this.configs.runtime(
        ownerId,
        conversation.modelConfigId,
      );
      const context = await this.contextBuilder.build(
        ownerId,
        conversationId,
        data.content,
      );
      const created = await this.prisma.$transaction(async (tx) => {
        const userMessage = await tx.message.create({
          data: {
            conversationId,
            role: 'USER',
            content: data.content,
            status: 'COMPLETED',
            clientRequestId: data.clientRequestId,
          },
        });
        const assistantMessage = await tx.message.create({
          data: {
            conversationId,
            role: 'ASSISTANT',
            content: '',
            status: 'STREAMING',
          },
        });
        const run = await tx.generationRun.create({
          data: {
            userId: ownerId,
            conversationId,
            modelConfigId: runtime.id,
            characterVersionId: conversation.characterVersionId,
            inputMessageId: userMessage.id,
            outputMessageId: assistantMessage.id,
            contextSnapshot: this.json(context.snapshot),
            promptVersion: `${intentAnalysisSkill.version}/${characterResponseSkill.version}/${consistencyEvaluationSkill.version}`,
          },
        });
        await tx.conversation.update({
          where: { id: conversationId },
          data: { updatedAt: new Date() },
        });
        return { userMessage, assistantMessage, run };
      });
      runId = created.run.id;
      assistantMessageId = created.assistantMessage.id;
      emit({
        type: 'meta',
        data: {
          runId,
          userMessageId: created.userMessage.id,
          assistantMessageId,
          skills: [
            'context-retrieval@1.0.0',
            `${intentAnalysisSkill.id}@${intentAnalysisSkill.version}`,
            `${characterResponseSkill.id}@${characterResponseSkill.version}`,
            `${consistencyEvaluationSkill.id}@${consistencyEvaluationSkill.version}`,
          ],
        },
      });

      const intentMessages = intentAnalysisSkill.buildMessages({
        currentInput: data.content,
        context: context.messages,
      });
      let intent: IntentResult = {
        intent: '继续对话',
        emotion: '未知',
        scene: '当前会话',
        risks: [],
        responseGuidance: ['自然回应用户'],
      };
      let intentCall = {
        content: '',
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      try {
        intentCall = await this.provider.complete(runtime, intentMessages, {
          maxTokens: 800,
          temperature: 0,
        });
        intent = intentAnalysisSkill.parse!(intentCall.content);
        await this.trace(
          created.run.id,
          'INTENT',
          intentMessages,
          intent,
          intentCall,
          true,
        );
        await this.usage(ownerId, runtime.id, 'INTENT', intentCall, true);
      } catch (error) {
        const errorCode = this.errorCode(error);
        await this.prisma.agentTrace.create({
          data: {
            generationRunId: created.run.id,
            stage: 'INTENT',
            inputSnapshot: this.json(intentMessages),
            outputSnapshot: this.json(intent),
            success: false,
            latencyMs: intentCall.latencyMs,
            inputTokens: intentCall.inputTokens,
            outputTokens: intentCall.outputTokens,
            errorCode,
          },
        });
        await this.configs.recordUsage({
          userId: ownerId,
          modelConfigId: runtime.id,
          usageType: 'INTENT',
          inputTokens: intentCall.inputTokens,
          outputTokens: intentCall.outputTokens,
          latencyMs: intentCall.latencyMs,
          success: false,
          errorCode,
        });
      }

      const generationMessages = characterResponseSkill.buildMessages({
        context: context.messages,
        intent,
      });
      const abort = new AbortController();
      let lastCancelCheck = 0;
      const generation = await this.provider.stream(
        runtime,
        generationMessages,
        async (chunk) => {
          if (Date.now() - lastCancelCheck > 500) {
            lastCancelCheck = Date.now();
            if (await this.redis.isCancelled(created.run.id)) abort.abort();
          }
          emit({ type: 'chunk', data: { content: chunk } });
        },
        abort.signal,
      );
      await this.trace(
        created.run.id,
        'GENERATION',
        generationMessages,
        { content: generation.content },
        generation,
        true,
      );
      await this.usage(ownerId, runtime.id, 'GENERATION', generation, true);

      let evaluation: EvaluationResult | { unavailable: true };
      let finalContent = generation.content;
      let repaired = false;
      let repairInputTokens = 0;
      let repairOutputTokens = 0;
      try {
        const evaluationMessages = consistencyEvaluationSkill.buildMessages({
          contextSnapshot: context.snapshot,
          userInput: data.content,
          response: generation.content,
        });
        const evaluationCall = await this.provider.complete(
          runtime,
          evaluationMessages,
          { maxTokens: 500, temperature: 0 },
        );
        evaluation = consistencyEvaluationSkill.parse!(evaluationCall.content);
        await this.trace(
          created.run.id,
          'EVALUATION',
          evaluationMessages,
          evaluation,
          evaluationCall,
          true,
        );
        await this.usage(
          ownerId,
          runtime.id,
          'EVALUATION',
          evaluationCall,
          true,
        );
      } catch (error) {
        evaluation = { unavailable: true };
        await this.prisma.agentTrace.create({
          data: {
            generationRunId: created.run.id,
            stage: 'EVALUATION',
            inputSnapshot: this.json({ skill: consistencyEvaluationSkill.id }),
            outputSnapshot: this.json(evaluation),
            success: false,
            latencyMs: 0,
            errorCode: this.errorCode(error),
          },
        });
      }

      if (this.needsRepair(evaluation)) {
        try {
          const repairMessages = responseRepairSkill.buildMessages({
            contextSnapshot: context.snapshot,
            userInput: data.content,
            response: generation.content,
            evaluation,
          });
          const repairCall = await this.provider.complete(
            runtime,
            repairMessages,
            { maxTokens: 1600, temperature: 0.2 },
          );
          const candidate = responseRepairSkill.parse!(repairCall.content);
          if (candidate.trim()) {
            finalContent = candidate.trim();
            repaired = true;
            repairInputTokens += repairCall.inputTokens;
            repairOutputTokens += repairCall.outputTokens;
            await this.trace(
              created.run.id,
              'GENERATION',
              repairMessages,
              { content: finalContent, repair: true },
              repairCall,
              true,
            );
            await this.usage(
              ownerId,
              runtime.id,
              'GENERATION',
              repairCall,
              true,
            );

            const confirmMessages = consistencyEvaluationSkill.buildMessages({
              contextSnapshot: context.snapshot,
              userInput: data.content,
              response: finalContent,
            });
            const confirmCall = await this.provider.complete(
              runtime,
              confirmMessages,
              { maxTokens: 500, temperature: 0 },
            );
            evaluation = consistencyEvaluationSkill.parse!(confirmCall.content);
            repairInputTokens += confirmCall.inputTokens;
            repairOutputTokens += confirmCall.outputTokens;
            await this.trace(
              created.run.id,
              'EVALUATION',
              confirmMessages,
              { ...evaluation, confirmationAfterRepair: true },
              confirmCall,
              true,
            );
            await this.usage(
              ownerId,
              runtime.id,
              'EVALUATION',
              confirmCall,
              true,
            );
            emit({
              type: 'repair',
              data: { content: finalContent, repaired: true },
            });
          }
        } catch (error) {
          await this.prisma.agentTrace.create({
            data: {
              generationRunId: created.run.id,
              stage: 'GENERATION',
              inputSnapshot: this.json({ skill: responseRepairSkill.id }),
              outputSnapshot: this.json({ keptOriginal: true }),
              success: false,
              latencyMs: 0,
              errorCode: this.errorCode(error),
            },
          });
        }
      }
      emit({ type: 'evaluation', data: evaluation });

      await this.prisma.$transaction([
        this.prisma.message.update({
          where: { id: created.assistantMessage.id },
          data: {
            content: finalContent,
            status: 'COMPLETED',
            metadata: this.json({ evaluation, repaired }),
          },
        }),
        this.prisma.generationRun.update({
          where: { id: created.run.id },
          data: {
            status: 'COMPLETED',
            inputTokens:
              intentCall.inputTokens +
              generation.inputTokens +
              repairInputTokens,
            outputTokens:
              intentCall.outputTokens +
              generation.outputTokens +
              repairOutputTokens,
            latencyMs: Date.now() - started,
            completedAt: new Date(),
          },
        }),
      ]);
      await this.memories.enqueueExtraction({
        ownerId,
        characterId: conversation.characterId,
        conversationId,
        sourceMessageId: created.userMessage.id,
        content: data.content,
        skill: 'memory-extraction@1.1.0',
      });
      await this.memories.refreshSummary(ownerId, conversationId);
      emit({
        type: 'done',
        data: { runId: created.run.id, messageId: created.assistantMessage.id },
      });
    } catch (error) {
      this.logger.error(
        'Conversation generation failed.',
        error instanceof Error ? error.stack : String(error),
      );
      const cancelled = runId ? await this.redis.isCancelled(runId) : false;
      if (assistantMessageId) {
        await this.prisma.message.update({
          where: { id: assistantMessageId },
          data: {
            status: cancelled ? 'CANCELLED' : 'FAILED',
            metadata: this.json({ errorCode: this.errorCode(error) }),
          },
        });
      }
      if (runId) {
        await this.prisma.generationRun.update({
          where: { id: runId },
          data: {
            status: cancelled ? 'CANCELLED' : 'FAILED',
            errorCode: this.errorCode(error),
            latencyMs: Date.now() - started,
            completedAt: new Date(),
          },
        });
      }
      throw error;
    } finally {
      if (runId) await this.redis.clearCancellation(runId);
      await this.redis.releaseLock(lockKey, lockToken);
    }
  }

  private async owned(ownerId: string, id: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id, ownerId },
    });
    if (!conversation) throw this.notFound();
    return conversation;
  }

  private needsRepair(
    evaluation: EvaluationResult | { unavailable: true },
  ): evaluation is EvaluationResult {
    return (
      'overall' in evaluation &&
      (evaluation.overall < 85 ||
        evaluation.personaConsistency < 90 ||
        evaluation.violations.length > 0)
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

  private trace(
    runId: string,
    stage: 'INTENT' | 'GENERATION' | 'EVALUATION',
    input: unknown,
    output: unknown,
    metrics: { latencyMs: number; inputTokens: number; outputTokens: number },
    success: boolean,
  ) {
    return this.prisma.agentTrace.create({
      data: {
        generationRunId: runId,
        stage,
        inputSnapshot: this.json(input),
        outputSnapshot: this.json(output),
        success,
        latencyMs: metrics.latencyMs,
        inputTokens: metrics.inputTokens,
        outputTokens: metrics.outputTokens,
        ...(!success ? { errorCode: 'STRUCTURED_OUTPUT_INVALID' } : {}),
      },
    });
  }

  private usage(
    userId: string,
    modelConfigId: string,
    usageType: 'INTENT' | 'GENERATION' | 'EVALUATION',
    metrics: { latencyMs: number; inputTokens: number; outputTokens: number },
    success: boolean,
  ) {
    return this.configs.recordUsage({
      userId,
      modelConfigId,
      usageType,
      ...metrics,
      success,
      ...(!success ? { errorCode: 'STRUCTURED_OUTPUT_INVALID' } : {}),
    });
  }

  private errorCode(error: unknown) {
    if (error instanceof DomainError) {
      const response = error.getResponse();
      if (typeof response === 'object' && response && 'code' in response)
        return String(response.code);
    }
    return error instanceof Error ? error.name : 'UNKNOWN_ERROR';
  }

  private notFound(message = '会话不存在或无权访问。') {
    return new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message });
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
