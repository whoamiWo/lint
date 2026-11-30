import type { ClaimExtractor, ProviderConfig } from '@lintwiki/core/ports/llm';
import { AnthropicExtractor } from './anthropic.js';
import { LocalDeterministicExtractor } from './local-deterministic.js';
import { OllamaExtractor } from './ollama.js';
import { OpenAIExtractor } from './openai.js';

export function createExtractor(config: ProviderConfig): ClaimExtractor {
  const promptVersion = config.promptVersion ?? 'claims-v1';
  if (config.provider === 'local-deterministic') return new LocalDeterministicExtractor();
  if (!config.model) throw new Error(`Provider ${config.provider} 必须配置 model。`);
  const baseUrl = config.baseUrl ?? (config.provider === 'ollama' ? 'http://127.0.0.1:11434' : config.provider === 'openai' ? 'https://api.openai.com/v1' : 'https://api.anthropic.com');
  const options = { baseUrl, model: config.model, apiKey: config.apiKey, promptVersion, timeoutMs: config.timeoutMs };
  if (config.provider === 'openai') return new OpenAIExtractor(options);
  if (config.provider === 'anthropic') return new AnthropicExtractor(options);
  return new OllamaExtractor(options);
}
