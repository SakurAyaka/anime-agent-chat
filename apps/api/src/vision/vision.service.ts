import { Injectable } from '@nestjs/common';
import { imageToTextSchema } from '@anime-agent/api-contracts';
import { imageToTextPassThroughSkill } from '../agents/skills';
import { DomainError } from '../common/domain-error';
import { parseInput } from '../common/zod';
import { ModelConfigService } from '../models/model-config.service';
import { OpenAiCompatibleProvider } from '../models/openai-compatible.provider';

export interface UploadedVisionImage {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

@Injectable()
export class VisionService {
  constructor(
    private readonly configs: ModelConfigService,
    private readonly provider: OpenAiCompatibleProvider,
  ) {}

  async describe(ownerId: string, input: unknown, image?: UploadedVisionImage) {
    const data = parseInput(imageToTextSchema, input);
    const detectedMimeType = this.validateImage(image);
    const config = await this.configs.runtime(
      ownerId,
      data.modelConfigId,
      'TEXT',
    );
    const prompt = imageToTextPassThroughSkill.buildMessages({
      prompt: data.prompt,
    })[0]?.content;
    if (prompt !== data.prompt) {
      throw new DomainError(
        'VISION_PROMPT_MODIFIED',
        '看图写话提示未能原样传递。',
        500,
      );
    }
    const result = await this.provider.completeVision(config, prompt, {
      bytes: new Uint8Array(image!.buffer),
      mimeType: detectedMimeType,
    });
    await this.configs.recordUsage({
      userId: ownerId,
      modelConfigId: config.id,
      usageType: 'TEXT',
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs: result.latencyMs,
      success: true,
    });
    return {
      content: result.content,
      modelConfigId: config.id,
      modelName: config.modelName,
      usage: {
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs: result.latencyMs,
      },
      skill: `${imageToTextPassThroughSkill.id}@${imageToTextPassThroughSkill.version}`,
    };
  }

  private validateImage(image?: UploadedVisionImage) {
    if (!image?.buffer.length) {
      throw new DomainError('VISION_IMAGE_REQUIRED', '请选择一张图片。', 400);
    }
    const bytes = image.buffer;
    if (
      bytes.length >= 8 &&
      bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      return 'image/png';
    }
    if (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    ) {
      return 'image/jpeg';
    }
    if (
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (
      bytes.length >= 6 &&
      ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))
    ) {
      return 'image/gif';
    }
    throw new DomainError(
      'VISION_IMAGE_INVALID',
      '仅支持 PNG、JPEG、WebP 或 GIF 图片。',
      400,
    );
  }
}
