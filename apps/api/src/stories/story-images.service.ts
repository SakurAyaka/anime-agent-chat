import { Injectable, NotFoundException } from '@nestjs/common';
import { storyImageCreateSchema } from '@anime-agent/api-contracts';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { parseInput } from '../common/zod';
import { DomainError } from '../common/domain-error';
import { ModelConfigService } from '../models/model-config.service';
import { OpenAiCompatibleImageProvider } from '../models/openai-compatible-image.provider';
import { CharacterImageResearchService } from '../characters/character-image-research.service';
import {
  characterAppearanceKeyPointsSkill,
  storyImagePromptSkill,
} from '../agents/skills';
import { StoryImageStorageService } from './story-image-storage.service';

type SourceProfile = {
  sourceTitle?: string;
  canonCharacterName?: string;
};

@Injectable()
export class StoryImagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configs: ModelConfigService,
    private readonly provider: OpenAiCompatibleImageProvider,
    private readonly imageResearch: CharacterImageResearchService,
    private readonly storage: StoryImageStorageService,
  ) {}

  async create(ownerId: string, storyId: string, input: unknown) {
    const data = parseInput(storyImageCreateSchema, input);
    const story = await this.prisma.story.findFirst({
      where: { id: storyId, ownerId },
      include: {
        character: true,
        characterVersion: true,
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
    const source = (story.character.sourceProfile ?? {}) as SourceProfile;
    const basePrompt = storyImagePromptSkill
      .buildMessages({
        characterName: story.character.name,
        characterType: story.character.type,
        sourceTitle: source.sourceTitle,
        characterManifest: story.characterVersion.manifest,
        storyPremise: story.premise,
        worldSetting: story.worldSetting,
        excerpt: data.excerpt,
        instruction: data.instruction,
      })
      .map((message) => message.content)
      .join('\n');

    const constraints =
      story.character.type === 'NON_ORIGINAL'
        ? '优先依据联网取得的人物形象参考图锁定脸型、发型、瞳色、种族特征、服饰和标志物；参考图的场景、动作和构图一律忽略。若找不到参考图，则以人物设定清单、人物背景和来源作品信息为唯一外观依据。'
        : '必须遵守角色清单中的物种、种族、解剖结构、外貌、服饰与标志特征。';

    let reference:
      | NonNullable<
          Awaited<ReturnType<CharacterImageResearchService['resolve']>>
        >
      | undefined;
    if (story.character.type === 'NON_ORIGINAL' && source.sourceTitle) {
      reference =
        (await this.imageResearch.resolve(
          story.character.id,
          source.canonCharacterName || story.character.name,
          source.sourceTitle,
        )) ?? undefined;
    }

    const appearanceKeyPoints = characterAppearanceKeyPointsSkill
      .buildMessages({
        characterName: story.character.name,
        sourceTitle: source.sourceTitle,
        characterManifest: story.characterVersion.manifest,
        reference: reference
          ? {
              sourceTitle: reference.sourceTitle,
              sourceDomain: reference.sourceDomain,
            }
          : undefined,
      })
      .map((message) => message.content)
      .join('\n');
    const referenceGuidance = reference
      ? '已附人物形象参考图，但该图片仅供参考。先结合“人物形象要点”核对脸型、五官、发型、发色、瞳色、肤色、物种/种族特征、身体结构、服饰和标志物；不要复制参考图中的背景、姿势、动作、光线、镜头、构图或情节。'
      : story.character.type === 'NON_ORIGINAL'
        ? '未找到可用的人物形象参考图。请完全依据以下人物设定清单、人物背景及来源作品信息绘制人物，不得自行添加未记载的种族或身体特征。来源作品：' +
          (source.sourceTitle ?? '未提供') +
          '。人物设定与背景：' +
          JSON.stringify(story.characterVersion.manifest)
        : '';

    const providerPrompt = [
      basePrompt,
      appearanceKeyPoints,
      referenceGuidance,
      '硬性约束：' + constraints,
    ]
      .filter(Boolean)
      .join('\n');

    const result = await this.provider.generate(
      imageConfig,
      providerPrompt,
      data.size,
      reference
        ? { bytes: reference.bytes, mimeType: reference.mimeType }
        : undefined,
    );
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
          prompt: providerPrompt,
          constraints,
          fileName,
          mimeType: result.mimeType,
          size: data.size,
          referenceImageUrl: reference?.imageUrl,
          referenceSourceUrl: reference?.sourcePageUrl,
          metadata: {
            skill: `${storyImagePromptSkill.id}@${storyImagePromptSkill.version}`,
            appearanceSkill: `${characterAppearanceKeyPointsSkill.id}@${characterAppearanceKeyPointsSkill.version}`,
            appearanceKeyPoints,
            providerMode: reference
              ? 'IMAGE_EDIT_WITH_CHARACTER_REFERENCE'
              : story.character.type === 'NON_ORIGINAL'
                ? 'IMAGE_GENERATION_FROM_CHARACTER_PROFILE'
                : 'IMAGE_GENERATION',
            latencyMs: result.latencyMs,
            referenceDomain: reference?.sourceDomain,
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
        latencyMs: result.latencyMs,
        success: true,
      });
      return image;
    } catch (error) {
      await this.storage.remove(fileName);
      throw error;
    }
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
      this.prisma.storyImage.delete({ where: { id: image.id } }),
    ]);
    await this.storage.remove(image.fileName);
  }

  private async owned(ownerId: string, storyId: string, imageId: string) {
    const image = await this.prisma.storyImage.findFirst({
      where: { id: imageId, storyId, ownerId },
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
