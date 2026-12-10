import type { ExtractionInput } from '@lintwiki/core/ports/llm';
import { postJson } from './http.js';
import { RemoteExtractor, type RemoteExtractorOptions } from './remote-base.js';
import { usageTokens } from './usage.js';

export class OllamaExtractor extends RemoteExtractor {
  constructor(options: Omit<RemoteExtractorOptions, 'provider'>) { super({ ...options, provider: 'ollama' }); }
  protected async request(input: ExtractionInput) {
    const body = { model: this.modelFor(input), stream: false, format: 'json', messages: [{ role: 'user', content: this.prompt(input) }] };
    const json = await postJson(`${this.options.baseUrl.replace(/\/$/, '')}/api/chat`, body, {}, this.options);
    const value = json as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number };
    const content = value.message?.content;
    if (!content) throw new Error('Ollama 响应缺少文本内容。');
    return { content, inputTokens: usageTokens(value.prompt_eval_count, 'prompt_eval_count'), outputTokens: usageTokens(value.eval_count, 'eval_count') };
  }
}
