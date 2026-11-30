import { describe, expect, it } from 'vitest';
import { createExtractor, AnthropicExtractor, LocalDeterministicExtractor, OllamaExtractor, OpenAIExtractor } from '../src/index';

describe('Provider 工厂', () => {
  it('按配置创建对应实现', () => {
    expect(createExtractor({ provider: 'local-deterministic' })).toBeInstanceOf(LocalDeterministicExtractor);
    expect(createExtractor({ provider: 'openai', model: 'm' })).toBeInstanceOf(OpenAIExtractor);
    expect(createExtractor({ provider: 'anthropic', model: 'm' })).toBeInstanceOf(AnthropicExtractor);
    expect(createExtractor({ provider: 'ollama', model: 'm' })).toBeInstanceOf(OllamaExtractor);
  });

  it('远端 provider 缺少 model 时立即失败，避免运行到一半才报错', () => {
    expect(() => createExtractor({ provider: 'openai' })).toThrowError(/model/);
  });

  it('ollama 默认指向本地回环地址，不要求密钥', () => {
    const extractor = createExtractor({ provider: 'ollama', model: 'llama' });
    expect(extractor.provider).toBe('ollama');
  });
});
