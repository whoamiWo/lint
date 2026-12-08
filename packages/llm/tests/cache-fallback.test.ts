import { describe, expect, it, vi } from 'vitest';
import { InMemoryExtractionCache, LocalDeterministicExtractor, OpenAIExtractor, withCache, withFallback } from '../src/index';
import type { ClaimExtractor, ExtractionInput, ExtractionResult } from '@lintwiki/core/ports/llm';

const input: ExtractionInput = {
  sourcePath: 'a.md',
  content: '# 标题\n\n## 要点\n- 一条要点\n',
  contentHash: 'hash-1',
  promptVersion: 'v1',
};

function countingExtractor(): { extractor: ClaimExtractor; calls: () => number } {
  let calls = 0;
  const result: ExtractionResult = {
    claims: [],
    provenance: {
      provider: 'openai', model: 'm', promptVersion: 'v1', inputHash: 'ih', sourceHash: 'hash-1',
      inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.1,
    },
    usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.1 },
  };
  return {
    extractor: {
      provider: 'openai',
      async extract() {
        calls += 1;
        return result;
      },
    },
    calls: () => calls,
  };
}

describe('抽取缓存', () => {
  it('同输入第二次命中缓存，不发请求', async () => {
    const { extractor, calls } = countingExtractor();
    const cached = withCache(extractor, new InMemoryExtractionCache(), 'm');

    await cached.extract(input);
    await cached.extract({ ...input });
    expect(calls()).toBe(1);
  });

  it('内容或提示词版本变化时缓存失效', async () => {
    const { extractor, calls } = countingExtractor();
    const cached = withCache(extractor, new InMemoryExtractionCache(), 'm');

    await cached.extract(input);
    await cached.extract({ ...input, contentHash: 'hash-2' });
    await cached.extract({ ...input, promptVersion: 'v2' });
    expect(calls()).toBe(3);
  });

  it('调用级 model 覆盖包装器模型并使用独立缓存键（S7.155）', async () => {
    const { extractor, calls } = countingExtractor();
    const cache = new InMemoryExtractionCache();
    const cached = withCache(extractor, cache, 'wrapper');

    await cached.extract({ ...input, model: 'model-a' });
    await cached.extract({ ...input, model: 'model-b' });
    expect(calls()).toBe(2);
  });

  it('不同 model 使用不同缓存键', async () => {
    const { extractor, calls } = countingExtractor();
    const cache = new InMemoryExtractionCache();
    await withCache(extractor, cache, 'model-a').extract(input);
    await withCache(extractor, cache, 'model-b').extract(input);
    expect(calls()).toBe(2);
  });
});

describe('调用级模型的远端执行（S7.156）', () => {
  it('请求体、provenance 和计价均使用 input.model', async () => {
    let requestedModel = '';
    const extractor = new OpenAIExtractor({
      baseUrl: 'http://local', model: 'gpt-4o-mini',
      fetch: async (_url, init) => {
        requestedModel = (JSON.parse(String(init?.body)) as { model: string }).model;
        return new Response(JSON.stringify({
          choices: [{ message: { content: '{"claims":[]}' } }],
          usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    const result = await extractor.extract({ ...input, model: 'gpt-4o' });
    expect(requestedModel).toBe('gpt-4o');
    expect(result.provenance.model).toBe('gpt-4o');
    expect(result.usage.estimatedCostUsd).toBe(2.5);
  });
});

describe('Provider 回退', () => {
  it('主模型失败时回退到本地，并明确标记 fallbackFrom', async () => {
    const failing: ClaimExtractor = {
      provider: 'openai',
      async extract() { throw new Error('network down'); },
    };
    const combined = withFallback(failing, new LocalDeterministicExtractor());
    const result = await combined.extract(input);

    expect(result.provenance.provider).toBe('local-deterministic');
    expect(result.provenance.fallbackFrom).toBe('openai');
    expect(result.provenance.estimatedCostUsd).toBe(0);
    expect(result.claims.length).toBeGreaterThan(0);
  });

  it('主模型成功时不触发回退', async () => {
    const { extractor, calls } = countingExtractor();
    const combined = withFallback(extractor, new LocalDeterministicExtractor());
    const result = await combined.extract(input);

    expect(calls()).toBe(1);
    expect(result.provenance.fallbackFrom).toBeUndefined();
  });
});

describe('provenance 脱敏', () => {
  it('不包含 API key 或请求头', async () => {
    const extractor = new LocalDeterministicExtractor();
    const result = await extractor.extract(input);
    const serialized = JSON.stringify(result);

    expect(serialized).not.toMatch(/api[_-]?key/i);
    expect(serialized).not.toContain('Bearer');
    expect(serialized).not.toContain('x-api-key');
  });
});

void vi;
