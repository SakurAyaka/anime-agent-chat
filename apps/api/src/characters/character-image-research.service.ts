import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { PrismaService } from '../prisma/prisma.service';

interface Candidate {
  imageUrl: string;
  pageUrl: string;
  title?: string;
}

export interface WebCharacterReference {
  imageUrl: string;
  sourcePageUrl: string;
  sourceTitle?: string;
  sourceDomain: string;
  bytes: Uint8Array;
  mimeType: string;
}

@Injectable()
export class CharacterImageResearchService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    characterId: string,
    characterName: string,
    sourceTitle: string,
  ): Promise<WebCharacterReference | null> {
    const cached = await this.prisma.characterReferenceImage.findFirst({
      where: { characterId },
      orderBy: { updatedAt: 'desc' },
    });
    if (cached) {
      try {
        const image = await this.download(cached.imageUrl);
        return {
          imageUrl: cached.imageUrl,
          sourcePageUrl: cached.sourcePageUrl,
          sourceTitle: cached.sourceTitle ?? undefined,
          sourceDomain: cached.sourceDomain,
          ...image,
        };
      } catch {
        // Cached links can expire. Continue with a fresh online search.
      }
    }

    const candidates = await this.search(characterName, sourceTitle);
    for (const candidate of candidates) {
      const pageDomain = this.domain(candidate.pageUrl);
      if (!pageDomain) continue;
      try {
        await this.assertPublicHttps(candidate.pageUrl);
        const image = await this.download(candidate.imageUrl);
        await this.prisma.characterReferenceImage.upsert({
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
            official: false,
          },
          update: {
            sourcePageUrl: candidate.pageUrl,
            sourceTitle: candidate.title,
            sourceDomain: pageDomain,
            mimeType: image.mimeType,
            official: false,
          },
        });
        return {
          imageUrl: candidate.imageUrl,
          sourcePageUrl: candidate.pageUrl,
          sourceTitle: candidate.title,
          sourceDomain: pageDomain,
          ...image,
        };
      } catch {
        // Try the next public image candidate.
      }
    }
    return null;
  }

  private async search(
    name: string,
    sourceTitle: string,
  ): Promise<Candidate[]> {
    const query = sourceTitle + ' ' + name + ' 人物立绘 角色设定图 头像 外貌';
    const configured = await this.searchConfigured(query);
    const bing = await this.searchBing(query);
    const seen = new Set<string>();
    return [...configured, ...bing]
      .filter((item) => {
        const key = `${item.pageUrl}
${item.imageUrl}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((left, right) => this.score(right) - this.score(left));
  }

  private score(candidate: Candidate) {
    const value = `${candidate.title ?? ''} ${candidate.pageUrl}`.toLowerCase();
    let score = 0;
    if (/official|官网|官方/.test(value)) score += 10;
    if (/立绘|设定|character|profile|portrait/.test(value)) score += 6;
    if (/wiki|fandom|萌娘|baike/.test(value)) score += 2;
    if (/pinterest|wallpaper|壁纸|同人/.test(value)) score -= 4;
    if (/screenshot|截图|场景|scene|cg/.test(value)) score -= 6;
    return score;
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
}
