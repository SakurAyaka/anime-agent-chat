import { Injectable, NotFoundException } from '@nestjs/common';
import {
  evaluationCaseInputSchema,
  evaluationRunInputSchema,
} from '@anime-agent/api-contracts';
import { Prisma } from '@prisma/client';
import { consistencyEvaluationSkill } from '../agents/skills';
import { parseInput } from '../common/zod';
import { ModelConfigService } from '../models/model-config.service';
import { OpenAiCompatibleProvider } from '../models/openai-compatible.provider';
import { PrismaService } from '../prisma/prisma.service';

interface Expectations {
  mustInclude: string[];
  mustNotInclude: string[];
  behavior?: string;
}

@Injectable()
export class EvaluationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configs: ModelConfigService,
    private readonly provider: OpenAiCompatibleProvider,
  ) {}

  list(ownerId: string, characterId?: string) {
    return this.prisma.evaluationCase.findMany({
      where: { ownerId, ...(characterId ? { characterId } : {}) },
      include: {
        character: { select: { id: true, name: true } },
        runs: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async create(ownerId: string, input: unknown) {
    const data = parseInput(evaluationCaseInputSchema, input);
    const character = await this.prisma.character.findFirst({
      where: { id: data.characterId, ownerId },
    });
    if (!character) throw this.notFound();
    return this.prisma.evaluationCase.create({
      data: {
        ownerId,
        characterId: data.characterId,
        name: data.name,
        input: data.input,
        expectations: this.json(data.expectations),
      },
    });
  }

  async run(ownerId: string, caseId: string, input: unknown) {
    const data = parseInput(evaluationRunInputSchema, input);
    const testCase = await this.prisma.evaluationCase.findFirst({
      where: { id: caseId, ownerId, active: true },
      include: {
        character: {
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        },
      },
    });
    if (!testCase || !testCase.character.versions[0]) throw this.notFound();
    const runtime = await this.configs.runtime(ownerId, data.modelConfigId);
    const run = await this.prisma.evaluationRun.create({
      data: { ownerId, caseId, modelConfigId: runtime.id },
    });
    const started = Date.now();
    try {
      const manifest = testCase.character.versions[0].manifest;
      const generation = await this.provider.complete(
        runtime,
        [
          {
            role: 'system',
            content: `严格扮演以下角色，只输出角色回复：${JSON.stringify(manifest)}`,
          },
          { role: 'user', content: testCase.input },
        ],
        { maxTokens: 1200, temperature: 0.7 },
      );
      await this.configs.recordUsage({
        userId: ownerId,
        modelConfigId: runtime.id,
        usageType: 'GENERATION',
        ...generation,
        success: true,
      });
      const judgeMessages = consistencyEvaluationSkill.buildMessages({
        contextSnapshot: {
          manifest,
          expectations: testCase.expectations,
        },
        userInput: testCase.input,
        response: generation.content,
      });
      const judged = await this.provider.complete(runtime, judgeMessages, {
        maxTokens: 500,
        temperature: 0,
      });
      await this.configs.recordUsage({
        userId: ownerId,
        modelConfigId: runtime.id,
        usageType: 'EVALUATION',
        ...judged,
        success: true,
      });
      const judge = consistencyEvaluationSkill.parse!(judged.content);
      const expectations = testCase.expectations as unknown as Expectations;
      const included = expectations.mustInclude.filter((value) =>
        generation.content.includes(value),
      );
      const forbidden = expectations.mustNotInclude.filter((value) =>
        generation.content.includes(value),
      );
      const ruleTotal =
        expectations.mustInclude.length + expectations.mustNotInclude.length;
      const rulePassed =
        included.length +
        (expectations.mustNotInclude.length - forbidden.length);
      const ruleScore = ruleTotal
        ? Math.round((rulePassed / ruleTotal) * 100)
        : 100;
      const overall = Math.round(ruleScore * 0.4 + judge.overall * 0.6);
      return this.prisma.evaluationRun.update({
        where: { id: run.id },
        data: {
          status: 'COMPLETED',
          response: generation.content,
          scores: this.json({
            overall,
            ruleScore,
            included,
            forbidden,
            judge,
            skill: `${consistencyEvaluationSkill.id}@${consistencyEvaluationSkill.version}`,
          }),
          latencyMs: Date.now() - started,
          inputTokens: generation.inputTokens + judged.inputTokens,
          outputTokens: generation.outputTokens + judged.outputTokens,
          completedAt: new Date(),
        },
      });
    } catch (error) {
      await this.prisma.evaluationRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
          latencyMs: Date.now() - started,
          completedAt: new Date(),
        },
      });
      throw error;
    }
  }

  async storyQuality() {
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const runs = await this.prisma.storyGenerationRun.findMany({
      where: { status: 'COMPLETED', startedAt: { gte: since } },
      include: {
        story: {
          select: {
            id: true,
            title: true,
            owner: { select: { username: true } },
            character: { select: { name: true } },
          },
        },
      },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });
    const score = (value: Prisma.JsonValue, key: string) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
      const candidate = value[key];
      return typeof candidate === 'number' ? candidate : 0;
    };
    const scored = runs.filter((run) => score(run.evaluation, 'overall') > 0);
    const average = (key: string) =>
      scored.length
        ? Math.round(
            scored.reduce(
              (total, run) => total + score(run.evaluation, key),
              0,
            ) / scored.length,
          )
        : 0;
    return {
      periodDays: 30,
      totals: { runs: runs.length, scored: scored.length },
      averages: {
        overall: average('overall'),
        personaConsistency: average('personaConsistency'),
        plotLogic: average('plotLogic'),
        continuity: average('continuity'),
        proseQuality: average('proseQuality'),
      },
      recent: runs.slice(0, 20).map((run) => ({
        id: run.id,
        story: run.story,
        status: run.status,
        evaluation: run.evaluation,
        latencyMs: run.latencyMs,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        startedAt: run.startedAt,
      })),
    };
  }

  async usage(ownerId: string) {
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const [totals, byType] = await Promise.all([
      this.prisma.modelUsageRecord.aggregate({
        where: { userId: ownerId, createdAt: { gte: since } },
        _sum: { inputTokens: true, outputTokens: true, latencyMs: true },
        _count: true,
      }),
      this.prisma.modelUsageRecord.groupBy({
        by: ['usageType'],
        where: { userId: ownerId, createdAt: { gte: since } },
        _sum: { inputTokens: true, outputTokens: true },
        _count: true,
      }),
    ]);
    return { periodDays: 30, totals, byType };
  }

  private notFound() {
    return new NotFoundException({
      code: 'EVALUATION_CASE_NOT_FOUND',
      message: '评估用例不存在或无权访问。',
    });
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
