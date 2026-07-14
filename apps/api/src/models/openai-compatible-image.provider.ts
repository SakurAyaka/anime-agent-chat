import { Injectable } from '@nestjs/common';
import { DomainError } from '../common/domain-error';
import type { ProviderConfig } from './openai-compatible.provider';
import { providerError } from './provider-errors';

interface ImagePayload {
  data?: Array<{ b64_json?: string; url?: string }>;
  error?: { code?: string; message?: string };
}

interface DashScopeImagePayload {
  code?: string;
  message?: string;
  output?: {
    choices?: Array<{
      message?: { content?: Array<{ image?: string }> };
    }>;
  };
}

export interface ImageBinary {
  bytes: Uint8Array;
  mimeType: string;
}

export interface ImageProviderResult extends ImageBinary {
  latencyMs: number;
}

@Injectable()
export class OpenAiCompatibleImageProvider {
  async generate(
    config: ProviderConfig,
    prompt: string,
    size: string,
    references: ImageBinary[] = [],
  ): Promise<ImageProviderResult> {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      if (this.isDashScopeNative(config.baseUrl)) {
        return await this.generateWithDashScope(
          config,
          prompt,
          size,
          references,
          controller.signal,
          started,
        );
      }
      const response = references[0]
        ? await this.edit(
            config,
            prompt,
            size,
            references[0],
            controller.signal,
          )
        : await this.create(config, prompt, size, controller.signal);
      const body = (await response.json().catch(() => ({}))) as ImagePayload;
      if (!response.ok) {
        throw providerError({
          operation: 'IMAGE',
          status: response.status,
          providerCode: body.error?.code,
          providerMessage: body.error?.message,
        });
      }
      const item = body.data?.[0];
      if (item?.b64_json) {
        return {
          bytes: new Uint8Array(Buffer.from(item.b64_json, 'base64')),
          mimeType: 'image/png',
          latencyMs: Date.now() - started,
        };
      }
      if (item?.url) {
        const image = await this.download(item.url, controller.signal);
        return { ...image, latencyMs: Date.now() - started };
      }
      throw new DomainError(
        'IMAGE_MODEL_EMPTY_RESPONSE',
        '生图模型没有返回 b64_json 或图片 URL。',
        502,
      );
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new DomainError('IMAGE_MODEL_TIMEOUT', '生图模型调用超时。', 504);
      }
      throw new DomainError(
        'IMAGE_MODEL_UNAVAILABLE',
        '无法连接生图模型服务。',
        503,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private isDashScopeNative(baseUrl: string) {
    try {
      const url = new URL(baseUrl);
      return (
        (url.hostname === 'dashscope.aliyuncs.com' ||
          url.hostname.endsWith('.maas.aliyuncs.com')) &&
        /\/api\/v1\/?$/.test(url.pathname)
      );
    } catch {
      return false;
    }
  }

  private async generateWithDashScope(
    config: ProviderConfig,
    prompt: string,
    size: string,
    references: ImageBinary[],
    signal: AbortSignal,
    started: number,
  ): Promise<ImageProviderResult> {
    const content: Array<{ image?: string; text?: string }> = [];
    for (const reference of references.slice(0, 3)) {
      content.push({
        image: `data:${reference.mimeType};base64,${Buffer.from(reference.bytes).toString('base64')}`,
      });
    }
    content.push({ text: prompt });

    const response = await fetch(
      `${config.baseUrl.replace(/\/$/, '')}/services/aigc/multimodal-generation/generation`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.modelName,
          input: { messages: [{ role: 'user', content }] },
          parameters: {
            n: 1,
            size: size.replace(/x/i, '*'),
            prompt_extend: false,
            negative_prompt:
              'wrong character, incorrect identity, changed facial features, changed hair color, changed eye color, incorrect species, missing signature accessories, cosplay, fan art redesign',
            watermark: false,
          },
        }),
        signal,
      },
    );
    const body = (await response
      .json()
      .catch(() => ({}))) as DashScopeImagePayload;
    if (!response.ok) {
      throw providerError({
        operation: 'IMAGE',
        status: response.status,
        providerCode: body.code,
        providerMessage: body.message,
      });
    }
    const imageUrl = body.output?.choices?.[0]?.message?.content?.find(
      (item) => item.image,
    )?.image;
    if (!imageUrl) {
      throw new DomainError(
        'IMAGE_MODEL_EMPTY_RESPONSE',
        body.message ?? '生图模型没有返回图片 URL。',
        502,
      );
    }
    const image = await this.download(imageUrl, signal);
    return { ...image, latencyMs: Date.now() - started };
  }
  private create(
    config: ProviderConfig,
    prompt: string,
    size: string,
    signal: AbortSignal,
  ) {
    return fetch(`${config.baseUrl.replace(/\/$/, '')}/images/generations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.modelName,
        prompt,
        n: 1,
        size,
        response_format: 'b64_json',
      }),
      signal,
    });
  }

  private edit(
    config: ProviderConfig,
    prompt: string,
    size: string,
    reference: ImageBinary,
    signal: AbortSignal,
  ) {
    const form = new FormData();
    form.set('model', config.modelName);
    form.set('prompt', prompt);
    form.set('n', '1');
    form.set('size', size);
    form.set('response_format', 'b64_json');
    form.set(
      'image',
      new Blob([new Uint8Array(reference.bytes)], { type: reference.mimeType }),
      'web-reference.png',
    );
    return fetch(`${config.baseUrl.replace(/\/$/, '')}/images/edits`, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.apiKey}` },
      body: form,
      signal,
    });
  }

  private async download(
    url: string,
    signal: AbortSignal,
  ): Promise<ImageBinary> {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new DomainError(
        'IMAGE_DOWNLOAD_FAILED',
        '无法下载模型返回的图片。',
        502,
      );
    }
    const mimeType = response.headers.get('content-type')?.split(';')[0] ?? '';
    if (!mimeType.startsWith('image/')) {
      throw new DomainError(
        'IMAGE_INVALID_CONTENT',
        '模型返回的 URL 不是图片。',
        502,
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 20 * 1024 * 1024) {
      throw new DomainError(
        'IMAGE_TOO_LARGE',
        '模型返回的图片超过 20MB。',
        502,
      );
    }
    return { bytes, mimeType };
  }
}
