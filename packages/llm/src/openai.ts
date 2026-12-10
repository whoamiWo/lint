import type { ExtractionInput } from '@lintwiki/core/ports/llm';
import { postJson } from './http.js';
import { RemoteExtractor, type RemoteExtractorOptions } from './remote-base.js';
import { usageTokens } from './usage.js';

export function assertSecureApiKeyTransport(baseUrl: string, apiKey?: string): void {
  if (!apiKey) return;
  const url = new URL(baseUrl);
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const loopback = hostname === 'localhost' || hostname.endsWith('.localhost')
    || hostname === '::1' || hostname === '0:0:0:0:0:0:0:1'
    || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  if (url.protocol === 'http:' && !loopback) {
    throw new Error('携带密钥时只能使用 HTTPS 或本机 loopback HTTP 地址。');
  }
}

export class OpenAIExtractor extends RemoteExtractor {
  constructor(options: Omit<RemoteExtractorOptions, 'provider'>) {
    assertSecureApiKeyTransport(options.baseUrl, options.apiKey);
    super({ ...options, provider: 'openai' });
  }
  protected async request(input: ExtractionInput) {
    const body = { model: this.modelFor(input), temperature: 0, messages: [{ role: 'user', content: this.prompt(input) }] };
    const json = await postJson(`${this.options.baseUrl.replace(/\/$/, '')}/chat/completions`, body, this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}, this.options);
    const value = json as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const content = value.choices?.[0]?.message?.content;
    if (!content) throw new Error('OpenAI 响应缺少文本内容。');
    return { content, inputTokens: usageTokens(value.usage?.prompt_tokens, 'prompt_tokens'), outputTokens: usageTokens(value.usage?.completion_tokens, 'completion_tokens') };
  }
}
