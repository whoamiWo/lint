import type { ExtractionInput } from '@lintwiki/core/ports/llm';
import { postJson } from './http.js';
import { RemoteExtractor, type RemoteExtractorOptions } from './remote-base.js';

export class AnthropicExtractor extends RemoteExtractor {
  constructor(options: Omit<RemoteExtractorOptions, 'provider'>) { super({ ...options, provider: 'anthropic' }); }
  protected async request(input: ExtractionInput) {
    const body = { model: this.modelFor(input), max_tokens: 4096, temperature: 0, messages: [{ role: 'user', content: this.prompt(input) }] };
    const json = await postJson(`${this.options.baseUrl.replace(/\/$/, '')}/v1/messages`, body, {
      ...(this.options.apiKey ? { 'x-api-key': this.options.apiKey } : {}),
      'anthropic-version': '2023-06-01',
    }, this.options);
    const value = json as { content?: Array<{ type?: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
    const content = value.content?.filter((item) => item.type === 'text').map((item) => item.text ?? '').join('');
    if (!content) throw new Error('Anthropic 响应缺少文本内容。');
    return { content, inputTokens: value.usage?.input_tokens, outputTokens: value.usage?.output_tokens };
  }
}
