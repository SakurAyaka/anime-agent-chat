import { Injectable } from '@nestjs/common';
import { DomainError } from '../common/domain-error';
import { providerError } from './provider-errors';

export interface ProviderConfig {
  baseUrl: string;
  modelName: string;
  apiKey: string;
  timeoutMs: number;
}

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ProviderResult {
  content: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
}

export interface VisionImage {
  bytes: Uint8Array;
  mimeType: string;
}
type OpenAiContent =
  string | Array<string | { type?: string; text?: string }> | null;

interface OpenAiResponse {
  choices?: Array<{ message?: { content?: OpenAiContent }; text?: string }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { code?: string; message?: string };
}

interface DashScopeResponse {
  output?: {
    choices?: Array<{ message?: { content?: OpenAiContent }; text?: string }>;
  };
  usage?: { input_tokens?: number; output_tokens?: number };
  code?: string;
  message?: string;
}
@Injectable()
export class OpenAiCompatibleProvider {
  async verify(
    config: ProviderConfig,
  ): Promise<{ latencyMs: number; capabilities: Record<string, boolean> }> {
    const result = await this.complete(
      config,
      [{ role: 'user', content: 'Reply with OK.' }],
      { maxTokens: 128, temperature: 0, allowEmpty: true },
    );
    return {
      latencyMs: result.latencyMs,
      capabilities: { text: true, streaming: true, structuredOutput: false },
    };
  }

  async complete(
    config: ProviderConfig,
    messages: ProviderMessage[],
    options: {
      maxTokens?: number;
      temperature?: number;
      allowEmpty?: boolean;
    } = {},
  ): Promise<ProviderResult> {
    const started = Date.now();
    const { signal, dispose } = this.timeoutSignal(config.timeoutMs);
    try {
      const response = await fetch(this.endpoint(config), {
        method: 'POST',
        headers: this.headers(config),
        body: JSON.stringify({
          model: config.modelName,
          messages,
          max_tokens: options.maxTokens ?? 1000,
          temperature: options.temperature ?? 0.7,
          stream: false,
        }),
        signal,
      });
      const body = (await response.json().catch(() => ({}))) as OpenAiResponse;
      if (!response.ok)
        this.throwResponse(
          response.status,
          body.error?.code,
          body.error?.message,
          'TEXT',
        );
      const content = this.extractContent(body);
      if (!content && !options.allowEmpty) {
        throw new DomainError(
          'MODEL_EMPTY_RESPONSE',
          '模型返回了空内容。',
          502,
        );
      }
      return {
        content,
        latencyMs: Date.now() - started,
        inputTokens:
          body.usage?.prompt_tokens ??
          this.estimateTokens(messages.map((m) => m.content).join('\n')),
        outputTokens:
          body.usage?.completion_tokens ??
          (content ? this.estimateTokens(content) : 0),
      };
    } catch (error) {
      this.rethrow(error);
    } finally {
      dispose();
    }
  }

  async completeVision(
    config: ProviderConfig,
    prompt: string,
    image: VisionImage,
  ): Promise<ProviderResult> {
    if (this.isDashScopeNative(config.baseUrl)) {
      return this.completeVisionWithDashScope(config, prompt, image);
    }
    const started = Date.now();
    const { signal, dispose } = this.timeoutSignal(config.timeoutMs);
    try {
      const response = await fetch(this.endpoint(config), {
        method: 'POST',
        headers: this.headers(config),
        body: JSON.stringify({
          model: config.modelName,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}`,
                  },
                },
              ],
            },
          ],
          max_tokens: 1600,
          stream: false,
        }),
        signal,
      });
      const body = (await response.json().catch(() => ({}))) as OpenAiResponse;
      if (!response.ok)
        this.throwResponse(
          response.status,
          body.error?.code,
          body.error?.message,
          'VISION',
        );
      const content = this.extractContent(body);
      if (!content) {
        throw new DomainError(
          'MODEL_EMPTY_RESPONSE',
          '模型返回了空内容。',
          502,
        );
      }
      return {
        content,
        latencyMs: Date.now() - started,
        inputTokens: body.usage?.prompt_tokens ?? this.estimateTokens(prompt),
        outputTokens:
          body.usage?.completion_tokens ?? this.estimateTokens(content),
      };
    } catch (error) {
      this.rethrow(error);
    } finally {
      dispose();
    }
  }
  private async completeVisionWithDashScope(
    config: ProviderConfig,
    prompt: string,
    image: VisionImage,
  ): Promise<ProviderResult> {
    const started = Date.now();
    const { signal, dispose } = this.timeoutSignal(config.timeoutMs);
    const imageData = `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}`;
    try {
      const response = await fetch(this.dashScopeEndpoint(config.baseUrl), {
        method: 'POST',
        headers: this.headers(config),
        body: JSON.stringify({
          model: config.modelName,
          input: {
            messages: [
              {
                role: 'user',
                content: [{ image: imageData }, { text: prompt }],
              },
            ],
          },
          parameters: { result_format: 'message' },
        }),
        signal,
      });
      const body = (await response
        .json()
        .catch(() => ({}))) as DashScopeResponse;
      if (!response.ok)
        this.throwResponse(response.status, body.code, body.message, 'VISION');
      const content = this.extractContent({
        choices: body.output?.choices,
      });
      if (!content) {
        throw new DomainError(
          'MODEL_EMPTY_RESPONSE',
          body.message ?? '模型返回了空内容。',
          502,
        );
      }
      return {
        content,
        latencyMs: Date.now() - started,
        inputTokens: body.usage?.input_tokens ?? this.estimateTokens(prompt),
        outputTokens: body.usage?.output_tokens ?? this.estimateTokens(content),
      };
    } catch (error) {
      this.rethrow(error);
    } finally {
      dispose();
    }
  }

  private isDashScopeNative(baseUrl: string) {
    try {
      const url = new URL(baseUrl);
      const isAliyunHost =
        url.hostname === 'dashscope.aliyuncs.com' ||
        (url.hostname.startsWith('dashscope-') &&
          url.hostname.endsWith('.aliyuncs.com')) ||
        url.hostname.endsWith('.maas.aliyuncs.com');
      return (
        isAliyunHost &&
        (/\/api\/v1\/?$/.test(url.pathname) ||
          /\/api\/v1\/services\/aigc\/multimodal-generation\/generation\/?$/.test(
            url.pathname,
          ))
      );
    } catch {
      return false;
    }
  }

  private dashScopeEndpoint(baseUrl: string) {
    const normalized = baseUrl.replace(/\/$/, '');
    return normalized.endsWith(
      '/services/aigc/multimodal-generation/generation',
    )
      ? normalized
      : `${normalized}/services/aigc/multimodal-generation/generation`;
  }
  async stream(
    config: ProviderConfig,
    messages: ProviderMessage[],
    onChunk: (content: string) => void | Promise<void>,
    externalSignal?: AbortSignal,
  ): Promise<ProviderResult> {
    const started = Date.now();
    const { signal: timeout, dispose } = this.timeoutSignal(config.timeoutMs);
    const signal = externalSignal
      ? AbortSignal.any([timeout, externalSignal])
      : timeout;
    let content = '';
    let inputTokens = 0;
    let outputTokens = 0;
    try {
      const response = await fetch(this.endpoint(config), {
        method: 'POST',
        headers: this.headers(config),
        body: JSON.stringify({
          model: config.modelName,
          messages,
          max_tokens: 1600,
          temperature: 0.8,
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal,
      });
      if (!response.ok) {
        const body = (await response
          .json()
          .catch(() => ({}))) as OpenAiResponse;
        this.throwResponse(
          response.status,
          body.error?.code,
          body.error?.message,
          'TEXT',
        );
      }
      if (!response.body)
        throw new DomainError(
          'MODEL_EMPTY_RESPONSE',
          '模型未返回流数据。',
          502,
        );
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const value = line.trim();
          if (!value.startsWith('data:')) continue;
          const data = value.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          const event = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          inputTokens = event.usage?.prompt_tokens ?? inputTokens;
          outputTokens = event.usage?.completion_tokens ?? outputTokens;
          const delta = event.choices?.[0]?.delta?.content;
          if (delta) {
            content += delta;
            await onChunk(delta);
          }
        }
      }
      if (!content)
        throw new DomainError(
          'MODEL_EMPTY_RESPONSE',
          '模型返回了空内容。',
          502,
        );
      return {
        content,
        latencyMs: Date.now() - started,
        inputTokens:
          inputTokens ||
          this.estimateTokens(messages.map((m) => m.content).join('\n')),
        outputTokens: outputTokens || this.estimateTokens(content),
      };
    } catch (error) {
      this.rethrow(error);
    } finally {
      dispose();
    }
  }

  private extractContent(body: OpenAiResponse) {
    const choice = body.choices?.[0];
    const raw = choice?.message?.content ?? choice?.text ?? '';
    if (typeof raw === 'string') return raw.trim();
    if (!Array.isArray(raw)) return '';
    return raw
      .map((part) => (typeof part === 'string' ? part : (part.text ?? '')))
      .join('')
      .trim();
  }
  private endpoint(config: ProviderConfig) {
    return `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  }

  private headers(config: ProviderConfig) {
    return {
      'content-type': 'application/json',
      authorization: `Bearer ${config.apiKey}`,
    };
  }

  private timeoutSignal(timeoutMs: number) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return {
      signal: controller.signal,
      dispose: () => clearTimeout(timer),
    };
  }

  private throwResponse(
    status: number,
    providerCode?: string,
    providerMessage?: string,
    operation: 'TEXT' | 'VISION' = 'TEXT',
  ): never {
    throw providerError({
      operation,
      status,
      providerCode,
      providerMessage,
    });
  }

  private rethrow(error: unknown): never {
    if (error instanceof DomainError) throw error;
    if (error instanceof Error && error.name === 'AbortError')
      throw new DomainError('MODEL_TIMEOUT', '模型调用超时或已取消。', 504);
    if (error instanceof SyntaxError)
      throw new DomainError(
        'MODEL_INVALID_STREAM',
        '模型流数据格式无效。',
        502,
      );
    throw new DomainError('MODEL_UNAVAILABLE', '无法连接模型服务。', 503);
  }

  private estimateTokens(value: string) {
    return Math.max(1, Math.ceil(value.length / 3));
  }
}
