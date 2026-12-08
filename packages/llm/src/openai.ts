import type { ExtractionInput } from '@lintwiki/core/ports/llm';
import { postJson } from './http.js';
import { RemoteExtractor, type RemoteExtractorOptions } from './remote-base.js';

export class OpenAIExtractor extends RemoteExtractor {
  constructor(options: Omit<RemoteExtractorOptions, 'provider'>) { super({ ...options, provider: 'openai' }); }
  protected async request(input: ExtractionInput) {
    const body = { model: this.modelFor(input), temperature: 0, messages: [{ role: 'user', content: this.prompt(input) }] };
    const json = await postJson(`${this.options.baseUrl.replace(/\/$/, '')}/chat/completions`, body, this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}, this.options);
    const value = json as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const content = value.choices?.[0]?.message?.content;
    if (!content) throw new Error('OpenAI 响应缺少文本内容。');
    return { content, inputTokens: value.usage?.prompt_tokens, outputTokens: value.usage?.completion_tokens };
  }
}
