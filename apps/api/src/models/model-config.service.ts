import { Injectable, NotFoundException } from '@nestjs/common';
import { modelConfigInputSchema } from '@anime-agent/api-contracts';
import { Prisma, type ModelPurpose, type ModelUsageType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SecretEncryptionService } from '../crypto/secret-encryption.service';
import { DomainError } from '../common/domain-error';
import { parseInput } from '../common/zod';

@Injectable()
export class ModelConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: SecretEncryptionService,
  ) {}

  list(ownerId: string) {
    return this.prisma.modelConfig.findMany({
      where: { ownerId },
      select: {
        id: true,
        name: true,
        purpose: true,
        baseUrl: true,
        modelName: true,
        apiKeyHint: true,
        status: true,
        capabilities: true,
        timeoutMs: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ purpose: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async create(ownerId: string, input: unknown) {
    const data = parseInput(modelConfigInputSchema, input);
    const secret = this.encryption.encrypt(data.apiKey);
    try {
      const config = await this.prisma.modelConfig.create({
        data: {
          ownerId,
          name: data.name,
          purpose: data.purpose,
          baseUrl: data.baseUrl.replace(/\/$/, ''),
          modelName: data.modelName,
          encryptedApiKey: secret.encrypted,
          apiKeyIv: secret.iv,
          apiKeyTag: secret.tag,
          apiKeyHint: data.apiKey.slice(-4).padStart(8, '•'),
          timeoutMs: data.timeoutMs,
          capabilities:
            data.purpose === 'TEXT'
              ? { text: true, streaming: true }
              : { imageGeneration: true, imageEdit: true },
        },
      });
      return {
        id: config.id,
        name: config.name,
        purpose: config.purpose,
        modelName: config.modelName,
        apiKeyHint: config.apiKeyHint,
      };
    } catch (error) {
      this.rethrowDuplicateName(error);
    }
  }

  async update(ownerId: string, id: string, input: unknown) {
    await this.owned(ownerId, id);
    const data = parseInput(modelConfigInputSchema, input);
    const secret = this.encryption.encrypt(data.apiKey);
    try {
      return await this.prisma.modelConfig.update({
        where: { id },
        data: {
          name: data.name,
          purpose: data.purpose,
          baseUrl: data.baseUrl.replace(/\/$/, ''),
          modelName: data.modelName,
          encryptedApiKey: secret.encrypted,
          apiKeyIv: secret.iv,
          apiKeyTag: secret.tag,
          apiKeyHint: data.apiKey.slice(-4).padStart(8, '•'),
          timeoutMs: data.timeoutMs,
          status: 'ACTIVE',
          capabilities:
            data.purpose === 'TEXT'
              ? { text: true, streaming: true }
              : { imageGeneration: true, imageEdit: true },
          lastVerifiedAt: null,
        },
        select: {
          id: true,
          name: true,
          purpose: true,
          modelName: true,
          apiKeyHint: true,
          status: true,
        },
      });
    } catch (error) {
      this.rethrowDuplicateName(error);
    }
  }

  async runtime(ownerId: string, id: string, purpose: ModelPurpose = 'TEXT') {
    const config = await this.prisma.modelConfig.findFirst({
      where: { id, ownerId, status: 'ACTIVE', purpose },
    });
    if (!config) {
      throw new DomainError(
        'MODEL_PURPOSE_MISMATCH',
        purpose === 'IMAGE'
          ? '请选择一个可用的生图模型配置。'
          : '请选择一个可用的生文模型配置。',
        400,
      );
    }
    const apiKey = this.encryption.decrypt({
      encrypted: config.encryptedApiKey,
      iv: config.apiKeyIv,
      tag: config.apiKeyTag,
    });
    return {
      id: config.id,
      ownerId: config.ownerId,
      name: config.name,
      purpose: config.purpose,
      baseUrl: config.baseUrl,
      modelName: config.modelName,
      timeoutMs: config.timeoutMs,
      apiKey,
    };
  }

  recordUsage(input: {
    userId: string;
    modelConfigId: string;
    usageType: ModelUsageType;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    success: boolean;
    errorCode?: string;
  }) {
    return this.prisma.modelUsageRecord.create({
      data: {
        userId: input.userId,
        modelConfigId: input.modelConfigId,
        usageType: input.usageType,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        latencyMs: input.latencyMs,
        success: input.success,
        errorCode: input.errorCode,
      },
    });
  }

  async disable(ownerId: string, id: string) {
    await this.owned(ownerId, id);
    return this.prisma.modelConfig.update({
      where: { id },
      data: { status: 'DISABLED' },
      select: { id: true, status: true },
    });
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.owned(ownerId, id);
    await this.prisma.modelConfig.delete({ where: { id } });
  }

  private async owned(ownerId: string, id: string) {
    const config = await this.prisma.modelConfig.findFirst({
      where: { id, ownerId },
    });
    if (!config) throw this.notFound();
    return config;
  }

  private rethrowDuplicateName(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new DomainError(
        'MODEL_CONFIG_NAME_TAKEN',
        '配置名称已存在，请使用其他名称。',
        409,
      );
    }
    throw error;
  }

  private notFound() {
    return new NotFoundException({
      code: 'MODEL_CONFIG_NOT_FOUND',
      message: '模型配置不存在。',
    });
  }
}
