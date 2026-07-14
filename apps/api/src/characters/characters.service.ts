import { Injectable, NotFoundException } from '@nestjs/common';
import {
  characterCreateSchema,
  characterProfileSchema,
  characterUpdateSchema,
  type CharacterSourceProfile,
  type CharacterType,
} from '@anime-agent/api-contracts';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { parseInput } from '../common/zod';
import { DomainError } from '../common/domain-error';
import { compileCharacterManifest } from './manifest.compiler';
import { CharacterResearchService } from './character-research.service';

@Injectable()
export class CharactersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly research: CharacterResearchService,
  ) {}

  list(ownerId: string) {
    return this.prisma.character.findMany({
      where: { ownerId },
      select: {
        id: true,
        name: true,
        summary: true,
        type: true,
        sourceProfile: true,
        status: true,
        currentVersion: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async get(ownerId: string, id: string) {
    const character = await this.prisma.character.findFirst({
      where: { id, ownerId },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (!character) throw this.notFound();
    return character;
  }

  drafts(ownerId: string) {
    return this.prisma.characterDraft.findMany({
      where: { ownerId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  createDraft(ownerId: string, body: { name?: string; payload?: unknown }) {
    return this.prisma.characterDraft.create({
      data: {
        ownerId,
        name: body.name?.trim(),
        payload: this.json(body.payload ?? {}),
      },
    });
  }

  async updateDraft(
    ownerId: string,
    id: string,
    body: { name?: string; payload?: unknown },
  ) {
    await this.ownedDraft(ownerId, id);
    return this.prisma.characterDraft.update({
      where: { id },
      data: {
        name: body.name?.trim(),
        ...(body.payload === undefined
          ? {}
          : { payload: this.json(body.payload) }),
      },
    });
  }

  async finalizeDraft(
    ownerId: string,
    id: string,
    body: {
      type?: CharacterType;
      sourceProfile?: CharacterSourceProfile;
      summary?: string;
      changeNote?: string;
    },
  ) {
    const draft = await this.ownedDraft(ownerId, id);
    return this.createFromInput(
      ownerId,
      { ...body, profile: draft.payload },
      id,
    );
  }

  async create(ownerId: string, body: unknown) {
    return this.createFromInput(ownerId, body);
  }

  async update(ownerId: string, id: string, body: unknown) {
    await this.owned(ownerId, id);
    const data = parseInput(characterUpdateSchema, body);
    let profile = parseInput(characterProfileSchema, data.profile);
    let sourceProfile = data.sourceProfile;
    if (data.type === 'NON_ORIGINAL' && sourceProfile) {
      const researched = await this.research.research(
        profile.identity.name,
        sourceProfile.sourceTitle,
      );
      if (researched.background) {
        profile = {
          ...profile,
          identity: {
            ...profile.identity,
            background: profile.identity.background || researched.background,
          },
        };
        sourceProfile = {
          ...sourceProfile,
          canonCharacterName:
            sourceProfile.canonCharacterName || profile.identity.name,
          canonBoundary:
            sourceProfile.canonBoundary || researched.background.slice(0, 5000),
          adaptationNotes:
            sourceProfile.adaptationNotes ||
            (researched.sources.length
              ? `自动检索来源：${researched.sources.join(' ')}`
              : undefined),
        };
      }
    }
    const manifest = compileCharacterManifest(
      profile,
      data.type,
      sourceProfile,
    );
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.character.findUniqueOrThrow({ where: { id } });
      const nextVersion = current.currentVersion + 1;
      await tx.characterVersion.create({
        data: {
          characterId: id,
          version: nextVersion,
          profile: this.json(profile),
          manifest: this.json(manifest),
          changeNote: data.changeNote ?? 'Updated from character card',
        },
      });
      return tx.character.update({
        where: { id },
        data: {
          name: profile.identity.name,
          summary: data.summary,
          type: data.type,
          sourceProfile: sourceProfile
            ? this.json(sourceProfile)
            : Prisma.JsonNull,
          currentVersion: nextVersion,
          status: 'ACTIVE',
        },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      });
    });
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.owned(ownerId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.story.deleteMany({ where: { characterId: id } });
      await tx.generationRun.deleteMany({
        where: { characterVersion: { characterId: id } },
      });
      await tx.conversation.deleteMany({ where: { characterId: id } });
      await tx.evaluationCase.deleteMany({ where: { characterId: id } });
      await tx.agentMemory.deleteMany({ where: { characterId: id } });
      await tx.character.delete({ where: { id } });
    });
  }

  async addVersion(
    ownerId: string,
    id: string,
    body: { profile?: unknown; changeNote?: string },
  ) {
    const character = await this.prisma.character.findFirst({
      where: { id, ownerId },
    });
    if (!character) throw this.notFound();
    const profile = parseInput(characterProfileSchema, body.profile);
    const sourceProfile = character.sourceProfile
      ? (character.sourceProfile as CharacterSourceProfile)
      : undefined;
    const manifest = compileCharacterManifest(
      profile,
      character.type,
      sourceProfile,
    );
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.character.findUniqueOrThrow({ where: { id } });
      const nextVersion = current.currentVersion + 1;
      const version = await tx.characterVersion.create({
        data: {
          characterId: id,
          version: nextVersion,
          profile: this.json(profile),
          manifest: this.json(manifest),
          changeNote: body.changeNote?.trim(),
        },
      });
      await tx.character.update({
        where: { id },
        data: { name: profile.identity.name, currentVersion: nextVersion },
      });
      return version;
    });
  }

  async archive(ownerId: string, id: string) {
    await this.owned(ownerId, id);
    return this.prisma.character.update({
      where: { id },
      data: { status: 'ARCHIVED' },
      select: { id: true, status: true },
    });
  }

  async owned(ownerId: string, id: string) {
    const character = await this.prisma.character.findFirst({
      where: { id, ownerId },
      include: {
        versions: { orderBy: { version: 'desc' }, take: 1 },
      },
    });
    if (!character) throw this.notFound();
    return character;
  }

  private async createFromInput(
    ownerId: string,
    body: unknown,
    draftId?: string,
  ) {
    const data = parseInput(characterCreateSchema, body);
    let profile = parseInput(characterProfileSchema, data.profile);
    let sourceProfile = data.sourceProfile;
    if (data.type === 'NON_ORIGINAL' && sourceProfile) {
      const researched = await this.research.research(
        profile.identity.name,
        sourceProfile.sourceTitle,
      );
      if (researched.background) {
        profile = {
          ...profile,
          identity: {
            ...profile.identity,
            background: profile.identity.background || researched.background,
          },
        };
        sourceProfile = {
          ...sourceProfile,
          canonCharacterName:
            sourceProfile.canonCharacterName || profile.identity.name,
          canonBoundary:
            sourceProfile.canonBoundary || researched.background.slice(0, 5000),
          adaptationNotes:
            sourceProfile.adaptationNotes ||
            (researched.sources.length
              ? `自动检索来源：${researched.sources.join(' ')}`
              : undefined),
        };
      }
    }
    const manifest = compileCharacterManifest(
      profile,
      data.type,
      sourceProfile,
    );
    return this.prisma.$transaction(async (tx) => {
      const character = await tx.character.create({
        data: {
          ownerId,
          name: profile.identity.name,
          summary: data.summary,
          type: data.type,
          sourceProfile: sourceProfile ? this.json(sourceProfile) : undefined,
          versions: {
            create: {
              version: 1,
              profile: this.json(profile),
              manifest: this.json(manifest),
              changeNote: data.changeNote ?? 'Initial version',
            },
          },
        },
        include: { versions: true },
      });
      if (draftId) await tx.characterDraft.delete({ where: { id: draftId } });
      return character;
    });
  }

  private async ownedDraft(ownerId: string, id: string) {
    const draft = await this.prisma.characterDraft.findFirst({
      where: { id, ownerId },
    });
    if (!draft)
      throw new NotFoundException({
        code: 'CHARACTER_DRAFT_NOT_FOUND',
        message: '角色草稿不存在。',
      });
    return draft;
  }

  private notFound() {
    return new NotFoundException({
      code: 'CHARACTER_NOT_FOUND',
      message: '角色不存在。',
    });
  }

  private json(value: unknown): Prisma.InputJsonValue {
    if (value === undefined)
      throw new DomainError('VALIDATION_ERROR', 'JSON内容不能为空。');
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
