import { Injectable, NotFoundException } from '@nestjs/common';
import {
  memoryCreateSchema,
  memoryUpdateSchema,
} from '@anime-agent/api-contracts';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { parseInput } from '../common/zod';

@Injectable()
export class MemoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async list(ownerId: string, characterId?: string) {
    return this.prisma.agentMemory.findMany({
      where: {
        ownerId,
        status: 'ACTIVE',
        ...(characterId ? { characterId } : {}),
      },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async listAdmin(characterId?: string) {
    return this.prisma.agentMemory.findMany({
      where: {
        status: 'ACTIVE',
        ...(characterId ? { characterId } : {}),
      },
      include: {
        character: { select: { id: true, name: true } },
        owner: { select: { id: true, username: true } },
      },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
      take: 500,
    });
  }

  async create(ownerId: string, input: unknown) {
    const data = parseInput(memoryCreateSchema, input);
    await this.assertCharacter(ownerId, data.characterId);
    if (data.conversationId) {
      const conversation = await this.prisma.conversation.findFirst({
        where: {
          id: data.conversationId,
          ownerId,
          characterId: data.characterId,
        },
      });
      if (!conversation) throw this.notFound();
    }
    return this.prisma.agentMemory.create({
      data: {
        ownerId,
        ...data,
        keywords: this.keywords(data.content),
        confidence: 1,
      },
    });
  }

  async update(ownerId: string, id: string, input: unknown) {
    const data = parseInput(memoryUpdateSchema, input);
    await this.owned(ownerId, id);
    return this.prisma.agentMemory.update({
      where: { id },
      data: {
        ...data,
        ...(data.content ? { keywords: this.keywords(data.content) } : {}),
      },
    });
  }

  async updateAdmin(id: string, input: unknown) {
    const data = parseInput(memoryUpdateSchema, input);
    await this.existing(id);
    return this.prisma.agentMemory.update({
      where: { id },
      data: {
        ...data,
        ...(data.content ? { keywords: this.keywords(data.content) } : {}),
      },
    });
  }

  async remove(ownerId: string, id: string) {
    await this.owned(ownerId, id);
    await this.prisma.agentMemory.update({
      where: { id },
      data: { status: 'DELETED', invalidatedAt: new Date() },
    });
  }

  async removeAdmin(id: string) {
    await this.existing(id);
    await this.prisma.agentMemory.update({
      where: { id },
      data: { status: 'DELETED', invalidatedAt: new Date() },
    });
  }

  async retrieveRelevant(
    ownerId: string,
    characterId: string,
    query: string,
    limit = 8,
  ) {
    const candidates = await this.prisma.agentMemory.findMany({
      where: { ownerId, characterId, status: 'ACTIVE', invalidatedAt: null },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
      take: 100,
    });
    const normalized = query.toLowerCase();
    const ranked = candidates
      .map((memory) => ({
        memory,
        score:
          (memory.pinned ? 100 : 0) +
          memory.keywords.reduce(
            (score, keyword) => score + (normalized.includes(keyword) ? 5 : 0),
            0,
          ) +
          memory.confidence,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ memory }) => memory);
    if (ranked.length) {
      await this.prisma.agentMemory.updateMany({
        where: { id: { in: ranked.map((memory) => memory.id) } },
        data: { lastUsedAt: new Date() },
      });
    }
    return ranked;
  }

  async enqueueExtraction(input: {
    ownerId: string;
    characterId: string;
    conversationId: string;
    sourceMessageId: string;
    content: string;
    skill?: string;
  }) {
    await this.redis.enqueue('memory-extraction', input);
  }

  async refreshSummary(ownerId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, ownerId },
      select: { summaryMessageCount: true },
    });
    if (!conversation) return;
    const count = await this.prisma.message.count({
      where: { conversationId, status: 'COMPLETED' },
    });
    if (count - conversation.summaryMessageCount < 12) return;
    const recent = await this.prisma.message.findMany({
      where: { conversationId, status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
      take: 16,
    });
    const summary = recent
      .reverse()
      .map(
        (message) =>
          `${message.role === 'USER' ? '用户' : '角色'}：${message.content.slice(0, 240)}`,
      )
      .join('\n');
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { summary: summary.slice(-6000), summaryMessageCount: count },
    });
  }

  private keywords(content: string) {
    return [
      ...new Set(
        content
          .toLowerCase()
          .split(/[\s,，。！？!?、:：;；"'()（）]+/)
          .map((value) => value.trim())
          .filter((value) => value.length >= 2)
          .slice(0, 20),
      ),
    ];
  }

  private async assertCharacter(ownerId: string, characterId: string) {
    const character = await this.prisma.character.findFirst({
      where: { id: characterId, ownerId },
    });
    if (!character) throw this.notFound();
  }

  private async owned(ownerId: string, id: string) {
    const memory = await this.prisma.agentMemory.findFirst({
      where: { id, ownerId, status: 'ACTIVE', invalidatedAt: null },
    });
    if (!memory) throw this.notFound();
    return memory;
  }

  private async existing(id: string) {
    const memory = await this.prisma.agentMemory.findFirst({
      where: { id, status: 'ACTIVE', invalidatedAt: null },
    });
    if (!memory) throw this.notFound();
    return memory;
  }

  private notFound() {
    return new NotFoundException({
      code: 'MEMORY_NOT_FOUND',
      message: '记忆不存在或无权访问。',
    });
  }
}
