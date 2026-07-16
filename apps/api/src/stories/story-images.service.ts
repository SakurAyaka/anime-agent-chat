import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { storyImageCreateSchema } from '@anime-agent/api-contracts';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { parseInput } from '../common/zod';
import { DomainError } from '../common/domain-error';
import { ModelConfigService } from '../models/model-config.service';
import { OpenAiCompatibleImageProvider } from '../models/openai-compatible-image.provider';
import {
  OpenAiCompatibleProvider,
  type ProviderConfig,
} from '../models/openai-compatible.provider';
import { CharacterImageResearchService } from '../characters/character-image-research.service';
import { CharacterResearchService } from '../characters/character-research.service';
import {
  characterAppearanceKeyPointsSkill,
  characterCanonicalAppearanceSkill,
  storyImagePromptSkill,
  storyImageSceneCharacterSkill,
} from '../agents/skills';
import { StoryImageStorageService } from './story-image-storage.service';

type SourceProfile = {
  sourceTitle?: string;
  canonBoundary?: string;
  canonCharacterName?: string;
};

type RuntimeConfig = ProviderConfig & { id: string };

@Injectable()
export class StoryImagesService implements OnModuleInit {
  private readonly processing = new Set<string>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly configs: ModelConfigService,
    private readonly provider: OpenAiCompatibleImageProvider,
    private readonly characterResearch: CharacterResearchService,
    private readonly textProvider: OpenAiCompatibleProvider,
    private readonly imageResearch: CharacterImageResearchService,
    private readonly storage: StoryImageStorageService,
  ) {}

  onModuleInit() {
    setTimeout(() => void this.recoverPendingTasks(), 1000);
  }

  async create(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyImageCreateSchema, input);
    const turn = await this.prisma.storyTurn.findFirst({
      where: {
        id: data.turnId,
        storyId,
        story: { ownerId, kind: 'STORY' },
      },
      select: { id: true, content: true },
    });
    if (!turn) throw this.notFound('故事段落不存在。');
    if (!turn.content.includes(data.excerpt))
      throw new DomainError(
        'INVALID_STORY_EXCERPT',
        '生图片段必须来自所选故事段落。',
        400,
      );
    await this.configs.runtime(ownerId, data.modelConfigId, 'IMAGE');
    const task = await this.prisma.imageTask.create({
      data: {
        ownerId,
        storyId,
        turnId: data.turnId,
        modelConfigId: data.modelConfigId,
        input: this.json(data),
      },
    });
    this.schedule(task.id);
    return task;
  }

  listTasks(ownerId: string, storyId: string) {
    return this.prisma.imageTask.findMany({
      where: { ownerId, storyId },
      include: { resultImage: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getTask(ownerId: string, storyId: string, taskId: string) {
    const task = await this.prisma.imageTask.findFirst({
      where: { id: taskId, ownerId, storyId },
      include: { resultImage: true },
    });
    if (!task) throw this.notFound('图片任务不存在。');
    return task;
  }

  async cancelTask(ownerId: string, storyId: string, taskId: string) {
    const task = await this.getTask(ownerId, storyId, taskId);
    if (
      task.status === 'SUCCEEDED' ||
      task.status === 'FAILED' ||
      task.status === 'CANCELLED'
    )
      return task;
    return this.prisma.imageTask.update({
      where: { id: taskId },
      data: {
        cancelRequestedAt: new Date(),
        ...(task.status === 'PENDING'
          ? { status: 'CANCELLED' as const, completedAt: new Date() }
          : {}),
      },
    });
  }

  async retryTask(ownerId: string, storyId: string, taskId: string) {
    const task = await this.getTask(ownerId, storyId, taskId);
    if (task.status !== 'FAILED')
      throw new DomainError(
        'IMAGE_TASK_NOT_RETRYABLE',
        '只有失败的图片任务可以重试。',
        409,
      );
    if (task.attempt >= task.maxAttempts)
      throw new DomainError(
        'IMAGE_TASK_RETRY_LIMIT',
        '图片任务已达到最大重试次数。',
        409,
      );
    const updated = await this.prisma.imageTask.update({
      where: { id: taskId },
      data: {
        status: 'PENDING',
        progress: 0,
        errorCode: null,
        errorMessage: null,
        cancelRequestedAt: null,
        startedAt: null,
        completedAt: null,
      },
    });
    this.schedule(taskId);
    return updated;
  }

  private async generateImage(
    ownerId: string,
    storyId: string,
    input: unknown,
  ) {
    const data = parseInput(storyImageCreateSchema, input);
    const story = await this.prisma.story.findFirst({
      where: { id: storyId, ownerId, kind: 'STORY' },
      include: {
        character: true,
        characterVersion: true,
        participants: {
          where: { status: 'ACTIVE' },
          orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            character: true,
            characterVersion: true,
            appearance: { include: { anchorImage: true } },
          },
        },
        turns: { where: { id: data.turnId }, take: 1 },
      },
    });
    if (!story) throw this.notFound('故事不存在。');
    const turn = story.turns[0];
    if (!turn) throw this.notFound('故事段落不存在。');
    if (!turn.content.includes(data.excerpt)) {
      throw new DomainError(
        'INVALID_STORY_EXCERPT',
        '生图片段必须来自所选故事段落。',
        400,
      );
    }

    const imageConfig = await this.configs.runtime(
      ownerId,
      data.modelConfigId,
      'IMAGE',
    );
    const textConfig = (await this.configs.runtime(
      ownerId,
      story.modelConfigId,
      'TEXT',
    )) as RuntimeConfig;
    const candidates = story.participants.map((participant) => {
      const source = (participant.character.sourceProfile ??
        {}) as SourceProfile;
      return {
        participantId: participant.id,
        name: participant.character.name,
        aliases: this.characterAliases(
          participant.character.name,
          participant.character.sourceProfile,
          participant.characterVersion.manifest,
        ),
        sourceTitle: source.sourceTitle,
      };
    });
    const participantById = new Map(
      story.participants.map((participant) => [participant.id, participant]),
    );
    let sceneDescription = data.excerpt;
    let sceneCharacters: Array<{
      participantId: string;
      mentionCount: number;
      actionSummary: string;
      visualState: string;
    }> = [];
    try {
      const analysisResult = await this.textProvider.complete(
        textConfig,
        storyImageSceneCharacterSkill.buildMessages({
          selectedText: data.excerpt,
          candidates,
        }),
        { maxTokens: 1600, temperature: 0 },
      );
      await this.recordTextUsage(
        ownerId,
        textConfig.id,
        'INTENT',
        analysisResult,
        true,
      );
      const parsed = storyImageSceneCharacterSkill.parse!(
        analysisResult.content,
      );
      const seen = new Set<string>();
      sceneCharacters = (
        Array.isArray(parsed.characters) ? parsed.characters : []
      )
        .filter(
          (character) =>
            character?.scenePresent === true &&
            participantById.has(character.participantId) &&
            !seen.has(character.participantId),
        )
        .map((character) => {
          seen.add(character.participantId);
          return {
            participantId: character.participantId,
            mentionCount: this.positiveInteger(character.mentionCount),
            actionSummary: this.optionalString(character.actionSummary),
            visualState: this.optionalString(character.visualState),
          };
        })
        .sort((left, right) => right.mentionCount - left.mentionCount);
      sceneDescription =
        this.optionalString(parsed.sceneDescription) || data.excerpt;
    } catch {
      sceneCharacters = candidates
        .map((candidate) => ({
          participantId: candidate.participantId,
          mentionCount: candidate.aliases.reduce(
            (total, alias) =>
              total + this.countOccurrences(data.excerpt, alias),
            0,
          ),
          actionSummary: '',
          visualState: '',
        }))
        .filter((character) => character.mentionCount > 0)
        .sort((left, right) => right.mentionCount - left.mentionCount);
    }

    const selectedParticipants = sceneCharacters.flatMap((sceneCharacter) => {
      const participant = participantById.get(sceneCharacter.participantId);
      return participant ? [{ participant, sceneCharacter }] : [];
    });

    await this.prisma.storyCharacterAppearance.updateMany({
      where: { storyId, anchorImageId: { not: null } },
      data: { anchorImageId: null },
    });

    const appearanceRecords: Array<{
      participantId: string;
      characterName: string;
      characterType: 'ORIGINAL' | 'NON_ORIGINAL';
      sourceTitle?: string;
      mentionCount: number;
      actionSummary: string;
      visualState: string;
      immutableTraits: string;
      canonicalReferenceId?: string;
    }> = [];

    for (const { participant, sceneCharacter } of selectedParticipants) {
      const source = (participant.character.sourceProfile ??
        {}) as SourceProfile;
      const canonicalName =
        source.canonCharacterName || participant.character.name;
      const canonicalReference =
        participant.character.type === 'NON_ORIGINAL' && source.sourceTitle
          ? ((await this.imageResearch.cached(
              participant.character.id,
              canonicalName,
              source.sourceTitle,
            )) ?? undefined)
          : undefined;
      const existingAppearance = participant.appearance;
      const existingState = this.objectValue(existingAppearance?.mutableState);
      let researchedCanon = this.relevantResearchText(
        source.canonBoundary,
        canonicalName,
        source.sourceTitle,
      );
      if (
        participant.character.type === 'NON_ORIGINAL' &&
        source.sourceTitle &&
        existingAppearance?.sourceKind !== 'CANONICAL_APPEARANCE_TEXT_V2'
      ) {
        try {
          const fresh = await this.characterResearch.research(
            canonicalName,
            source.sourceTitle,
          );
          researchedCanon = [
            this.relevantResearchText(
              fresh.background,
              canonicalName,
              source.sourceTitle,
            ),
            researchedCanon,
          ]
            .filter(Boolean)
            .join('\n\n')
            .slice(0, 8000);
        } catch {
          // The configured model can still use canonical knowledge when search is unavailable.
        }
      }

      const manifest = this.objectValue(participant.characterVersion.manifest);
      const identity = this.objectValue(manifest.identity);
      const compiledTraits = characterAppearanceKeyPointsSkill
        .buildMessages({
          characterName: participant.character.name,
          sourceTitle: source.sourceTitle,
          characterManifest: participant.characterVersion.manifest,
          reference: canonicalReference
            ? {
                visualTraits: canonicalReference.visualTraits,
              }
            : undefined,
        })
        .map((message) => message.content)
        .join('\n');
      const canonicalArchive =
        existingAppearance?.sourceKind === 'CANONICAL_APPEARANCE_TEXT_V2' &&
        existingAppearance.immutableTraits.trim()
          ? {
              immutableTraits: existingAppearance.immutableTraits,
              confidence: this.finiteNumber(
                existingState.canonicalConfidence,
                1,
              ),
              evidenceBasis: this.stringArray(existingState.evidenceBasis),
            }
          : await this.buildCanonicalAppearance({
              ownerId,
              runtime: textConfig,
              characterType: participant.character.type,
              characterName: participant.character.name,
              canonicalName,
              sourceTitle: source.sourceTitle,
              explicitAppearance: this.optionalString(identity.appearance),
              species: this.optionalString(identity.species),
              ageDescription: this.optionalString(identity.ageDescription),
              researchedCanon,
              verifiedVisualTraits: canonicalReference?.visualTraits,
              fallback: compiledTraits,
            });
      const immutableTraits = canonicalArchive.immutableTraits;
      const canonicalReferenceId =
        canonicalReference?.id ?? existingAppearance?.canonicalReferenceId;
      await this.prisma.storyCharacterAppearance.upsert({
        where: { participantId: participant.id },
        create: {
          storyId,
          participantId: participant.id,
          characterId: participant.characterId,
          characterVersionId: participant.characterVersionId,
          canonicalReferenceId,
          immutableTraits,
          mutableState: {
            appearanceVersion: 2,
            canonicalConfidence: canonicalArchive.confidence,
            evidenceBasis: canonicalArchive.evidenceBasis,
            visualState: sceneCharacter.visualState,
            actionSummary: sceneCharacter.actionSummary,
          },
          sourceKind: 'CANONICAL_APPEARANCE_TEXT_V2',
        },
        update: {
          immutableTraits,
          canonicalReferenceId,
          anchorImageId: null,
          mutableState: {
            ...existingState,
            appearanceVersion: 2,
            canonicalConfidence: canonicalArchive.confidence,
            evidenceBasis: canonicalArchive.evidenceBasis,
            visualState: sceneCharacter.visualState,
            actionSummary: sceneCharacter.actionSummary,
          },
          sourceKind: 'CANONICAL_APPEARANCE_TEXT_V2',
        },
      });
      appearanceRecords.push({
        participantId: participant.id,
        characterName: participant.character.name,
        characterType: participant.character.type,
        sourceTitle: source.sourceTitle,
        mentionCount: sceneCharacter.mentionCount,
        actionSummary: sceneCharacter.actionSummary,
        visualState: sceneCharacter.visualState,
        immutableTraits,
        canonicalReferenceId: canonicalReference?.id,
      });
    }

    const providerPrompt = storyImagePromptSkill
      .buildMessages({
        storyPremise: story.premise,
        worldSetting: story.worldSetting,
        excerpt: data.excerpt,
        instruction: data.instruction,
        sceneDescription,
        characters: appearanceRecords.map((appearance) => ({
          name: appearance.characterName,
          characterType: appearance.characterType,
          sourceTitle: appearance.sourceTitle,
          mentionCount: appearance.mentionCount,
          actionSummary: appearance.actionSummary,
          visualState: appearance.visualState,
          immutableTraits: appearance.immutableTraits,
        })),
      })
      .map((message) => message.content)
      .join('\n');
    const constraints = appearanceRecords.length
      ? `必须恰好绘制${appearanceRecords.length}名已有角色卡人物，不得遗漏、增加、复制或融合；角色身份、作品来源与文字外貌特征必须正确对应。`
      : '选中文本没有匹配到已有角色卡人物；画面中不得出现人物、路人或人形剪影。';

    const finalPrompt = providerPrompt;
    const result = await this.provider.generate(
      imageConfig,
      finalPrompt,
      data.size,
    );
    const totalLatencyMs = result.latencyMs;
    const storageId = randomUUID();
    const fileName = await this.storage.save(
      storageId,
      result.bytes,
      result.mimeType,
    );
    try {
      const image = await this.prisma.storyImage.create({
        data: {
          ownerId,
          storyId,
          turnId: turn.id,
          modelConfigId: imageConfig.id,
          prompt: finalPrompt,
          constraints,
          fileName,
          mimeType: result.mimeType,
          size: data.size,
          metadata: {
            skill: `${storyImagePromptSkill.id}@${storyImagePromptSkill.version}`,
            sceneAnalysisSkill: `${storyImageSceneCharacterSkill.id}@${storyImageSceneCharacterSkill.version}`,
            appearanceSkill: `${characterAppearanceKeyPointsSkill.id}@${characterAppearanceKeyPointsSkill.version}`,
            canonicalAppearanceSkill: `${characterCanonicalAppearanceSkill.id}@${characterCanonicalAppearanceSkill.version}`,
            appearanceResearchMode: 'TEXT_WEB_RESEARCH_AND_PERSISTED_CANON',
            sceneCharacterCount: appearanceRecords.length,
            sceneCharacters: appearanceRecords.map((appearance) => ({
              participantId: appearance.participantId,
              name: appearance.characterName,
              sourceTitle: appearance.sourceTitle,
              mentionCount: appearance.mentionCount,
              canonicalReferenceId: appearance.canonicalReferenceId,
            })),
            providerMode: 'TEXT_ONLY_APPEARANCE_TRAITS',
            referenceImagesPassedToProvider: 0,
            attempts: 1,
            evaluation: null,
            imageInspectionMode: 'DISABLED_NO_VISION_MODEL_PURPOSE',
            latencyMs: totalLatencyMs,
            promptExtend: false,
          },
        },
        include: {
          modelConfig: {
            select: { id: true, name: true, modelName: true, purpose: true },
          },
        },
      });
      await this.configs.recordUsage({
        userId: ownerId,
        modelConfigId: imageConfig.id,
        usageType: 'IMAGE',
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: totalLatencyMs,
        success: true,
      });
      return image;
    } catch (error) {
      await this.storage.remove(fileName);
      throw error;
    }
  }

  private schedule(taskId: string) {
    if (this.processing.has(taskId)) return;
    setTimeout(() => void this.processTask(taskId), 0);
  }

  private async recoverPendingTasks() {
    await this.prisma.imageTask.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'PENDING',
        progress: 0,
        errorCode: 'TASK_RECOVERED',
        errorMessage: '服务重启后任务已重新排队。',
        startedAt: null,
      },
    });
    const pending = await this.prisma.imageTask.findMany({
      where: { status: 'PENDING' },
      select: { id: true },
      take: 100,
    });
    pending.forEach((task) => this.schedule(task.id));
  }

  private async processTask(taskId: string) {
    if (this.processing.has(taskId)) return;
    this.processing.add(taskId);
    try {
      const task = await this.prisma.imageTask.findUnique({
        where: { id: taskId },
      });
      if (!task || task.status !== 'PENDING') return;
      await this.prisma.imageTask.update({
        where: { id: taskId },
        data: {
          status: 'RUNNING',
          progress: 10,
          attempt: { increment: 1 },
          startedAt: new Date(),
          errorCode: null,
          errorMessage: null,
        },
      });
      const image = await this.generateImage(
        task.ownerId,
        task.storyId,
        task.input,
      );
      const latest = await this.prisma.imageTask.findUnique({
        where: { id: taskId },
      });
      if (latest?.cancelRequestedAt) {
        await this.prisma.storyImage.deleteMany({ where: { id: image.id } });
        await this.storage.remove(image.fileName);
        await this.prisma.imageTask.update({
          where: { id: taskId },
          data: {
            status: 'CANCELLED',
            progress: 0,
            completedAt: new Date(),
          },
        });
        return;
      }
      await this.prisma.imageTask.update({
        where: { id: taskId },
        data: {
          status: 'SUCCEEDED',
          progress: 100,
          resultImageId: image.id,
          completedAt: new Date(),
        },
      });
    } catch (error) {
      const task = await this.prisma.imageTask.findUnique({
        where: { id: taskId },
      });
      if (task) {
        await this.prisma.imageTask.update({
          where: { id: taskId },
          data: {
            status: task.cancelRequestedAt ? 'CANCELLED' : 'FAILED',
            progress: 0,
            errorCode: this.errorCode(error),
            errorMessage:
              error instanceof Error
                ? error.message.slice(0, 1000)
                : '图片生成失败。',
            completedAt: new Date(),
          },
        });
      }
    } finally {
      this.processing.delete(taskId);
    }
  }

  private characterAliases(
    name: string,
    sourceProfile: unknown,
    manifest: unknown,
  ) {
    const source = this.objectValue(sourceProfile);
    const manifestObject = this.objectValue(manifest);
    const identity = this.objectValue(manifestObject.identity);
    const values = [
      name,
      source.canonCharacterName,
      identity.nickname,
      identity.alias,
      ...this.stringArray(identity.aliases),
      ...this.stringArray(identity.nicknames),
    ];
    return values
      .filter(
        (value): value is string =>
          typeof value === 'string' && value.trim().length > 0,
      )
      .map((value) => value.trim())
      .filter((value, index, items) => items.indexOf(value) === index);
  }

  private countOccurrences(text: string, expected: string) {
    const source = text.toLocaleLowerCase();
    const value = expected.trim().toLocaleLowerCase();
    if (!value) return 0;
    let count = 0;
    let offset = 0;
    while ((offset = source.indexOf(value, offset)) >= 0) {
      count += 1;
      offset += value.length;
    }
    return count;
  }

  private objectValue(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private stringArray(value: unknown) {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  }
  private optionalString(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
  }

  private positiveInteger(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : 1;
  }

  private async buildCanonicalAppearance(input: {
    ownerId: string;
    runtime: RuntimeConfig;
    characterType: 'ORIGINAL' | 'NON_ORIGINAL';
    characterName: string;
    canonicalName: string;
    sourceTitle?: string;
    explicitAppearance: string;
    species: string;
    ageDescription: string;
    researchedCanon: string;
    verifiedVisualTraits?: string;
    fallback: string;
  }) {
    try {
      const result = await this.textProvider.complete(
        input.runtime,
        characterCanonicalAppearanceSkill.buildMessages({
          characterType: input.characterType,
          characterName: input.characterName,
          canonicalName: input.canonicalName,
          sourceTitle: input.sourceTitle,
          explicitAppearance: input.explicitAppearance || undefined,
          species: input.species || undefined,
          ageDescription: input.ageDescription || undefined,
          researchedCanon: input.researchedCanon || undefined,
          verifiedVisualTraits: input.verifiedVisualTraits,
        }),
        { maxTokens: 1400, temperature: 0 },
      );
      await this.recordTextUsage(
        input.ownerId,
        input.runtime.id,
        'INTENT',
        result,
        true,
      );
      const parsed = characterCanonicalAppearanceSkill.parse!(result.content);
      const fixedTraits = this.compactStrings(parsed.fixedTraits);
      const signatureOutfit = this.compactStrings(parsed.signatureOutfit);
      const forbiddenTraits = this.compactStrings(parsed.forbiddenTraits);
      if (!fixedTraits.length && !signatureOutfit.length) {
        throw new Error('EMPTY_CANONICAL_APPEARANCE');
      }
      const identitySummary =
        this.optionalString(parsed.identitySummary) ||
        [
          input.canonicalName,
          input.sourceTitle ? `（${input.sourceTitle}）` : '',
        ].join('');
      return {
        immutableTraits: [
          `身份锚点：${identitySummary}`,
          fixedTraits.length ? `固定外貌：${fixedTraits.join('；')}` : '',
          signatureOutfit.length
            ? `原作识别服装：${signatureOutfit.join('；')}（服饰可随剧情合理变化，但身份识别元素保持一致）`
            : '',
          forbiddenTraits.length
            ? `禁止走样：${forbiddenTraits.join('；')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
        confidence: Math.max(
          0,
          Math.min(1, this.finiteNumber(parsed.confidence, 0.5)),
        ),
        evidenceBasis: this.compactStrings(parsed.evidenceBasis),
      };
    } catch {
      return {
        immutableTraits: input.fallback,
        confidence: 0,
        evidenceBasis: ['角色卡与作品身份回退档案'],
      };
    }
  }

  private relevantResearchText(
    text: string | undefined,
    characterName: string,
    sourceTitle?: string,
  ) {
    if (!text?.trim()) return '';
    const blocks = text
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean);
    const character = this.normalizeIdentity(characterName);
    const source = this.normalizeIdentity(sourceTitle ?? '');
    const containsCharacter = (block: string) =>
      this.normalizeIdentity(block).includes(character);
    const strict = source
      ? blocks.filter((block) => {
          const normalized = this.normalizeIdentity(block);
          return normalized.includes(character) && normalized.includes(source);
        })
      : blocks.filter(containsCharacter);
    return (strict.length ? strict : blocks.filter(containsCharacter))
      .join('\n\n')
      .slice(0, 8000);
  }

  private normalizeIdentity(value: string) {
    return value.toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  }

  private compactStrings(value: unknown) {
    return this.stringArray(value)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 8);
  }

  private finiteNumber(value: unknown, fallback: number) {
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : fallback;
  }

  private errorCode(error: unknown) {
    if (error instanceof DomainError) {
      const response = error.getResponse();
      if (typeof response === 'object' && response && 'code' in response)
        return String(response.code);
    }
    return error instanceof Error ? error.name : 'IMAGE_GENERATION_FAILED';
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private recordTextUsage(
    ownerId: string,
    modelConfigId: string,
    usageType: 'INTENT' | 'EVALUATION',
    result: { latencyMs: number; inputTokens: number; outputTokens: number },
    success: boolean,
  ) {
    return this.configs.recordUsage({
      userId: ownerId,
      modelConfigId,
      usageType,
      ...result,
      success,
    });
  }

  async content(ownerId: string, storyId: string, imageId: string) {
    const image = await this.owned(ownerId, storyId, imageId);
    return {
      bytes: await this.storage.read(image.fileName),
      mimeType: image.mimeType,
    };
  }

  async remove(ownerId: string, storyId: string, imageId: string) {
    const image = await this.owned(ownerId, storyId, imageId);
    const markers = [
      image.id,
      image.fileName,
      image.referenceImageUrl,
      image.referenceSourceUrl,
    ].filter((value): value is string => Boolean(value));
    await this.prisma.$transaction([
      this.prisma.agentMemory.deleteMany({
        where: {
          ownerId,
          OR: markers.map((marker) => ({ content: { contains: marker } })),
        },
      }),
      this.prisma.imageTask.deleteMany({
        where: { ownerId, storyId, resultImageId: image.id },
      }),
      this.prisma.storyImage.delete({ where: { id: image.id } }),
    ]);
    await this.storage.remove(image.fileName);
  }

  private async owned(ownerId: string, storyId: string, imageId: string) {
    const image = await this.prisma.storyImage.findFirst({
      where: {
        id: imageId,
        storyId,
        ownerId,
        story: { kind: 'STORY' },
      },
    });
    if (!image) throw this.notFound('故事图片不存在。');
    return image;
  }

  private notFound(message: string) {
    return new NotFoundException({
      code: 'STORY_IMAGE_NOT_FOUND',
      message,
    });
  }
}
