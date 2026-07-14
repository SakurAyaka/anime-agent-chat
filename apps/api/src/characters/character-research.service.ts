import { Injectable } from '@nestjs/common';

interface WikiPage {
  pageid: number;
  title: string;
  extract?: string;
}

interface WikiResponse {
  query?: { pages?: Record<string, WikiPage> };
}

export interface CharacterResearch {
  background: string;
  sources: string[];
}

@Injectable()
export class CharacterResearchService {
  async research(
    name: string,
    sourceTitle: string,
  ): Promise<CharacterResearch> {
    const results = (
      await Promise.all([
        this.searchConfiguredProvider(name, sourceTitle),
        this.searchGeneralWeb(name, sourceTitle),
        this.search('zh', name, sourceTitle),
        this.search('en', name, sourceTitle),
      ])
    ).filter((result) => result.background);
    return {
      background: results
        .map((result) => result.background)
        .join('\n\n')
        .slice(0, 8000),
      sources: [...new Set(results.flatMap((result) => result.sources))].slice(
        0,
        10,
      ),
    };
  }

  private async searchConfiguredProvider(
    name: string,
    sourceTitle: string,
  ): Promise<CharacterResearch> {
    const endpoint = process.env.CHARACTER_RESEARCH_API_URL?.trim();
    if (!endpoint) return { background: '', sources: [] };
    try {
      const url = new URL(endpoint);
      url.searchParams.set(
        'q',
        `"${name}" "${sourceTitle}" 角色 官方 外貌 设定`,
      );
      url.searchParams.set('format', 'json');
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) return { background: '', sources: [] };
      const payload = (await response.json()) as {
        results?: Array<{ title?: string; content?: string; url?: string }>;
      };
      const results = (payload.results ?? [])
        .filter((item) =>
          this.isRelevant(
            `${item.title ?? ''}\n${item.content ?? ''}\n${item.url ?? ''}`,
            name,
            sourceTitle,
          ),
        )
        .slice(0, 5);
      return {
        background: results
          .map((item) => `${item.title ?? ''}\n${item.content ?? ''}`.trim())
          .filter(Boolean)
          .join('\n\n'),
        sources: results.flatMap((item) => (item.url ? [item.url] : [])),
      };
    } catch {
      return { background: '', sources: [] };
    }
  }

  private async searchGeneralWeb(
    name: string,
    sourceTitle: string,
  ): Promise<CharacterResearch> {
    try {
      const query = encodeURIComponent(
        `"${name}" "${sourceTitle}" 角色 官方 外貌 设定`,
      );
      const response = await fetch(
        `https://www.bing.com/search?format=rss&q=${query}`,
        {
          headers: {
            'user-agent': 'Mozilla/5.0 AnimeAgentChat/1.0',
          },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) return { background: '', sources: [] };
      const xml = await response.text();
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)]
        .map((match) => ({
          title: this.xmlValue(match[1], 'title'),
          description: this.xmlValue(match[1], 'description'),
          link: this.xmlValue(match[1], 'link'),
        }))
        .filter((item) =>
          this.isRelevant(
            `${item.title}\n${item.description}\n${item.link}`,
            name,
            sourceTitle,
          ),
        )
        .slice(0, 5);
      return {
        background: items
          .map((item) => `${item.title}\n${item.description}`.trim())
          .filter(Boolean)
          .join('\n\n'),
        sources: items.flatMap((item) => (item.link ? [item.link] : [])),
      };
    } catch {
      return { background: '', sources: [] };
    }
  }

  private xmlValue(xml: string, tag: string): string {
    const value = xml.match(
      new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'),
    )?.[1];
    return (value ?? '')
      .replace(/<!\[CDATA\[|\]\]>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  private async search(
    language: string,
    name: string,
    sourceTitle: string,
  ): Promise<CharacterResearch> {
    try {
      const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        generator: 'search',
        gsrsearch: `${name} ${sourceTitle}`,
        gsrlimit: '3',
        prop: 'extracts',
        exintro: '1',
        explaintext: '1',
        exchars: '2400',
        redirects: '1',
      });
      const response = await fetch(
        `https://${language}.wikipedia.org/w/api.php?${params.toString()}`,
        {
          headers: {
            'user-agent': 'AnimeAgentChat/1.0 (self-hosted character research)',
          },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) return { background: '', sources: [] };
      const payload = (await response.json()) as WikiResponse;
      const pages = Object.values(payload.query?.pages ?? {})
        .filter(
          (page) =>
            page.extract?.trim() &&
            this.isRelevant(
              `${page.title}\n${page.extract}`,
              name,
              sourceTitle,
            ),
        )
        .slice(0, 2);
      return {
        background: pages
          .map((page) => `${page.title}\n${page.extract?.trim()}`)
          .join('\n\n')
          .slice(0, 8000),
        sources: pages.map(
          (page) => `https://${language}.wikipedia.org/?curid=${page.pageid}`,
        ),
      };
    } catch {
      return { background: '', sources: [] };
    }
  }
  private isRelevant(text: string, name: string, sourceTitle: string) {
    const value = this.normalize(text);
    return (
      this.includesIdentity(value, name) &&
      this.includesIdentity(value, sourceTitle)
    );
  }

  private includesIdentity(value: string, expected: string) {
    const normalized = this.normalize(expected);
    return normalized.length >= 2 && value.includes(normalized);
  }

  private normalize(value: string) {
    return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  }
}
