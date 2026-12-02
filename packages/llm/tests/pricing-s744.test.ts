import { describe, expect, it } from 'vitest';
import type { ExtractionInput, LlmProviderName } from '@lintwiki/core/ports/llm';
import { RemoteExtractor, type RemoteExtractorOptions } from '../src/remote-base';

const input: ExtractionInput = {
  sourcePath: 'a.md',
  content: '# A\n\n## 要点\n- 一条。\n',
  contentHash: 'hash-1',
  promptVersion: 'claims-v1',
};

const VALID = JSON.stringify({
  claims: [
    {
      subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。',
      evidence: [{ sourcePath: 'a.md', startLine: 4, endLine: 4, quote: '使用 Redis 缓存。' }],
    },
  ],
});

class Stub extends RemoteExtractor {
  constructor(options: Omit<RemoteExtractorOptions, 'baseUrl'> & { provider: Exclude<LlmProviderName, 'local-deterministic'> }) {
    super({ baseUrl: 'http://127.0.0.1:1', ...options });
  }
  protected override async request() {
    return { content: VALID, inputTokens: 1_000_000, outputTokens: 1_000_000 };
  }
}

describe('成本估算（S7.44）', () => {
  it('ollama 是本地免费模型，成本恒为 0', async () => {
    const result = await new Stub({ provider: 'ollama', model: 'llama3' }).extract(input);
    expect(result.usage.estimatedCostUsd).toBe(0);
    expect(result.provenance.estimatedCostUsd).toBe(0);
  });

  it('gpt-4o 按 2.5/10 美元每百万输入/输出计费', async () => {
    const result = await new Stub({ provider: 'openai', model: 'gpt-4o' }).extract(input);
    expect(result.usage.estimatedCostUsd).toBeCloseTo(12.5, 6);
  });

  it('claude-sonnet 按 3/15 计费，而不是所有 anthropic 模型都按 0.8', async () => {
    const result = await new Stub({ provider: 'anthropic', model: 'claude-sonnet-4-20250514' }).extract(input);
    expect(result.usage.estimatedCostUsd).toBeCloseTo(18, 6);
  });

  it('未知模型按厂商默认价计费，输出 token 也计价', async () => {
    const result = await new Stub({ provider: 'openai', model: 'some-future-model' }).extract(input);
    expect(result.usage.estimatedCostUsd).toBeCloseTo(0.75, 6);
  });

  it('显式覆盖输入单价时，输出单价仍取模型单价表', async () => {
    const result = await new Stub({
      provider: 'anthropic', model: 'claude-sonnet-4-20250514', pricePerMillionInputTokens: 1,
    }).extract(input);
    expect(result.usage.estimatedCostUsd).toBeCloseTo(16, 6);
  });
});
