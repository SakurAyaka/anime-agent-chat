import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { PrismaService } from '../prisma/prisma.service';

interface Candidate {
  imageUrl: string;
  pageUrl: string;
  title?: string;
}

export interface ReferenceVerification {
  matches: boolean;
  confidence: number;
  visualTraits: string;
  evidence: string[];
  rejectionReason?: string;
}

export interface ReferenceVerificationInput {
  characterName: string;
  sourceTitle: string;
  candidateTitle?: string;
  candidateDomain: string;
  bytes: Uint8Array;
  mimeType: string;
}

export interface WebCharacterReference {
  id: string;
  imageUrl: string;
  sourcePageUrl: string;
  sourceTitle?: string;
  sourceDomain: string;
  visualTraits: string;
  confidence: number;
}

@Injectable()
export class CharacterImageResearchService {
  constructor(private readonly prisma: PrismaService) {}

  async cached(
    characterId: string,
    characterName: string,
    sourceTitle: string,
  ): Promise<WebCharacterReference | null> {
    const cached = await this.prisma.characterReferenceImage.findFirst({
      where: {
        characterId,
        validatedAt: { not: null },
        verifiedCharacterName: { equals: characterName, mode: 'insensitive' },
        verifiedSourceTitle: { equals: sourceTitle, mode: 'insensitive' },
        visualTraits: { not: null },
      },
      orderBy: [{ official: 'desc' }, { updatedAt: 'desc' }],
    });
    if (!cached?.visualTraits) return null;
    const validation = this.objectValue(cached.validation);
    return {
      id: cached.id,
      imageUrl: cached.imageUrl,
      sourcePageUrl: cached.sourcePageUrl,
      sourceTitle: cached.sourceTitle ?? undefined,
      sourceDomain: cached.sourceDomain,
      visualTraits: cached.visualTraits,
      confidence: this.numberValue(validation.confidence, 1),
    };
  }

  async resolve(
    characterId: string,
    characterName: string,
    sourceTitle: string,
    options: {
      queries?: string[] | (() => Promise<string[]>);
      verify: (
        input: ReferenceVerificationInput,
      ) => Promise<ReferenceVerification | null>;
    },
  ): Promise<WebCharacterReference | null> {
    const cached = await this.prisma.characterReferenceImage.findFirst({
      where: {
        characterId,
        validatedAt: { not: null },
        verifiedCharacterName: { equals: characterName, mode: 'insensitive' },
        verifiedSourceTitle: { equals: sourceTitle, mode: 'insensitive' },
        visualTraits: { not: null },
      },
      orderBy: [{ official: 'desc' }, { updatedAt: 'desc' }],
    });
    if (cached?.visualTraits) {
      const validation = this.objectValue(cached.validation);
      return {
        id: cached.id,
        imageUrl: cached.imageUrl,
        sourcePageUrl: cached.sourcePageUrl,
        sourceTitle: cached.sourceTitle ?? undefined,
        sourceDomain: cached.sourceDomain,
        visualTraits: cached.visualTraits,
        confidence: this.numberValue(validation.confidence, 1),
      };
    }

    const generatedQueries =
      typeof options.queries === 'function'
        ? await options.queries()
        : options.queries;
    const candidates = await this.search(
      characterName,
      sourceTitle,
      generatedQueries,
    );
    for (const candidate of candidates.slice(0, 6)) {
      if (!this.matchesIdentityText(candidate, characterName, sourceTitle)) {
        continue;
      }
      const pageDomain = this.domain(candidate.pageUrl);
      if (!pageDomain) continue;
      try {
        await this.assertPublicHttps(candidate.pageUrl);
        const image = await this.download(candidate.imageUrl);
        const verification = await options.verify({
          characterName,
          sourceTitle,
          candidateTitle: candidate.title,
          candidateDomain: pageDomain,
          ...image,
        });
        if (
          !verification?.matches ||
          verification.confidence < 0.75 ||
          !verification.visualTraits.trim()
        ) {
          continue;
        }
        const official = /official|官网|官方/.test(
          `${candidate.title ?? ''} ${candidate.pageUrl}`.toLowerCase(),
        );
        const saved = await this.prisma.characterReferenceImage.upsert({
          where: {
            characterId_imageUrl: { characterId, imageUrl: candidate.imageUrl },
          },
          create: {
            characterId,
            imageUrl: candidate.imageUrl,
            sourcePageUrl: candidate.pageUrl,
            sourceTitle: candidate.title,
            sourceDomain: pageDomain,
            mimeType: image.mimeType,
            official,
            verifiedCharacterName: characterName,
            verifiedSourceTitle: sourceTitle,
            visualTraits: verification.visualTraits.trim(),
            validation: {
              mode: 'VISION_MODEL',
              confidence: verification.confidence,
              evidence: verification.evidence,
            },
            validatedAt: new Date(),
          },
          update: {
            sourcePageUrl: candidate.pageUrl,
            sourceTitle: candidate.title,
            sourceDomain: pageDomain,
            mimeType: image.mimeType,
            official,
            verifiedCharacterName: characterName,
            verifiedSourceTitle: sourceTitle,
            visualTraits: verification.visualTraits.trim(),
            validation: {
              mode: 'VISION_MODEL',
              confidence: verification.confidence,
              evidence: verification.evidence,
            },
            validatedAt: new Date(),
          },
        });
        return {
          id: saved.id,
          imageUrl: candidate.imageUrl,
          sourcePageUrl: candidate.pageUrl,
          sourceTitle: candidate.title,
          sourceDomain: pageDomain,
          visualTraits: verification.visualTraits.trim(),
          confidence: verification.confidence,
        };
      } catch {
        // Reject unverifiable candidates and continue automatically.
      }
    }
    return null;
  }

  private async search(
    name: string,
    sourceTitle: string,
    generatedQueries: string[] = [],
  ): Promise<Candidate[]> {
    const required = `${sourceTitle} ${name}`;
    const queries = [
      ...generatedQueries,
      `${required} 官方 角色立绘 设定图`,
      `${required} character official profile full body`,
      `${required} 游戏 番剧 角色档案 外貌`,
    ]
      .map((query) => query.trim())
      .filter(
        (query, index, items) =>
          query &&
          items.indexOf(query) === index &&
          this.queryHasIdentity(query, name, sourceTitle),
      )
      .slice(0, 4);
    const groups = await Promise.all(
      queries.map(async (query) => [
        ...(await this.searchConfigured(query)),
        ...(await this.searchBing(query)),
      ]),
    );
    const seen = new Set<string>();
    return groups
      .flat()
      .filter((item) => {
        const key = `${item.pageUrl}\n${item.imageUrl}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort(
        (left, right) =>
          this.score(right, name, sourceTitle) -
          this.score(left, name, sourceTitle),
      );
  }

  private score(candidate: Candidate, name: string, sourceTitle: string) {
    const value = this.searchableText(candidate);
    let score = 0;
    if (this.includesNormalized(value, name)) score += 20;
    if (this.includesNormalized(value, sourceTitle)) score += 20;
    if (/official|官网|官方/.test(value)) score += 10;
    if (/立绘|设定|character|profile|portrait|full.?body/.test(value))
      score += 6;
    if (/wiki|fandom|萌娘|baike/.test(value)) score += 2;
    if (/pinterest|wallpaper|壁纸|同人|fanart|cosplay/.test(value)) score -= 20;
    if (/screenshot|截图|场景|scene|cg/.test(value)) score -= 6;
    return score;
  }

  private queryHasIdentity(query: string, name: string, sourceTitle: string) {
    const value = this.normalize(query);
    return (
      value.includes(this.normalize(name)) &&
      value.includes(this.normalize(sourceTitle))
    );
  }

  private matchesIdentityText(
    candidate: Candidate,
    name: string,
    sourceTitle: string,
  ) {
    const value = this.searchableText(candidate);
    return (
      this.includesNormalized(value, name) &&
      this.includesNormalized(value, sourceTitle) &&
      !/同人|fanart|cosplay|壁纸|wallpaper/.test(value)
    );
  }

  private searchableText(candidate: Candidate) {
    let pageUrl = candidate.pageUrl;
    try {
      pageUrl = decodeURIComponent(pageUrl);
    } catch {
      // Keep the original URL.
    }
    return this.normalize(`${candidate.title ?? ''} ${pageUrl}`);
  }

  private includesNormalized(value: string, expected: string) {
    const normalized = this.normalize(expected);
    return normalized.length >= 2 && value.includes(normalized);
  }

  private normalize(value: string) {
    return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  }

  private async searchConfigured(query: string): Promise<Candidate[]> {
    const endpoint = (
      process.env.CHARACTER_IMAGE_SEARCH_API_URL ??
      process.env.CHARACTER_RESEARCH_API_URL
    )?.trim();
    if (!endpoint) return [];
    try {
      const url = new URL(endpoint);
      url.searchParams.set('q', query);
      url.searchParams.set('format', 'json');
      url.searchParams.set('categories', 'images');
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) return [];
      const payload = (await response.json()) as {
        results?: Array<{
          img_src?: string;
          thumbnail_src?: string;
          image?: string;
          url?: string;
          source_url?: string;
          title?: string;
        }>;
      };
      return (payload.results ?? []).flatMap((item) => {
        const imageUrl = this.httpsUrl(
          item.img_src ?? item.image ?? item.thumbnail_src,
        );
        const pageUrl = this.httpsUrl(item.source_url ?? item.url);
        return imageUrl && pageUrl
          ? [{ imageUrl, pageUrl, title: item.title }]
          : [];
      });
    } catch {
      return [];
    }
  }

  private async searchBing(query: string): Promise<Candidate[]> {
    try {
      const response = await fetch(
        `https://www.bing.com/images/search?q=${encodeURIComponent(query)}`,
        {
          headers: { 'user-agent': 'Mozilla/5.0 AnimeAgentChat/1.0' },
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!response.ok) return [];
      const html = await response.text();
      return [...html.matchAll(/\sm="({&quot;[\s\S]*?})"/g)]
        .slice(0, 40)
        .flatMap((match) => {
          try {
            const item = JSON.parse(this.decode(match[1])) as {
              murl?: string;
              purl?: string;
              turl?: string;
              t?: string;
            };
            const imageUrl =
              this.httpsUrl(item.murl) || this.httpsUrl(item.turl);
            const pageUrl = this.httpsUrl(item.purl);
            return imageUrl && pageUrl
              ? [{ imageUrl, pageUrl, title: item.t }]
              : [];
          } catch {
            return [];
          }
        });
    } catch {
      return [];
    }
  }

  private async download(url: string) {
    let current = url;
    for (let redirect = 0; redirect < 4; redirect += 1) {
      await this.assertPublicHttps(current);
      const response = await fetch(current, {
        headers: { 'user-agent': 'Mozilla/5.0 AnimeAgentChat/1.0' },
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new Error('invalid redirect');
        current = new URL(location, current).toString();
        continue;
      }
      if (!response.ok) throw new Error('image download failed');
      const mimeType =
        response.headers.get('content-type')?.split(';')[0] ?? '';
      if (!mimeType.startsWith('image/')) throw new Error('not an image');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 15 * 1024 * 1024) {
        throw new Error('invalid image size');
      }
      return { bytes, mimeType };
    }
    throw new Error('too many redirects');
  }

  private async assertPublicHttps(value: string) {
    const url = new URL(value);
    if (url.protocol !== 'https:') throw new Error('https required');
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local')) {
      throw new Error('private host');
    }
    const addresses = isIP(host)
      ? [{ address: host }]
      : await lookup(host, { all: true });
    if (
      !addresses.length ||
      addresses.some((item) => this.privateIp(item.address))
    ) {
      throw new Error('private address');
    }
  }

  private privateIp(address: string) {
    const normalized = address.toLowerCase();
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:')
    ) {
      return true;
    }
    const value = normalized.replace(/^::ffff:/, '');
    const parts = value.split('.').map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
      return false;
    }
    return (
      parts[0] === 0 ||
      parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    );
  }

  private httpsUrl(value?: string) {
    if (!value) return '';
    try {
      const url = new URL(value);
      if (url.protocol === 'http:') url.protocol = 'https:';
      return url.protocol === 'https:' ? url.toString() : '';
    } catch {
      return '';
    }
  }

  private domain(value: string) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:') return '';
      return url.hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  private decode(value: string) {
    return value
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\u002f/g, '/');
  }

  private objectValue(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private numberValue(value: unknown, fallback: number) {
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : fallback;
  }
}
