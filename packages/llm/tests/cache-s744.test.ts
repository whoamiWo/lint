import { describe, expect, it } from 'vitest';
import type { ClaimExtractor, ExtractionInput, ExtractionResult } from '@lintwiki/core/ports/llm';
import { InMemoryExtractionCache, withCache } from '../src/cache';
import { withFallback } from '../src/fallback';

const input: ExtractionInput = {
  sourcePath: 'a.md', content: '# A\n', contentHash: 'h', promptVersion: 'claims-v1',
};

const localResult: ExtractionResult = {
  claims: [],
  provenance: {
    provider: 'local-deterministic', model: null, promptVersion: 'claims-v1', inputHash: 'x', sourceHash: 'y',
    inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0,
  },
  usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 },
};

function failingPrimary(): ClaimExtractor & { calls: number } {
  const extractor = {
    provider: 'openai' as const,
    calls: 0,
    async extract(): Promise<ExtractionResult> {
      extractor.calls += 1;
      throw new Error('远端不可用。');
    },
  };
  return extractor;
}

describe('缓存与降级组合（S7.44）', () => {
  it('降级结果不得写进主 provider 的缓存', async () => {
    const primary = failingPrimary();
    const fallback: ClaimExtractor = { provider: 'local-deterministic', async extract() { return localResult; } };
    const cache = new InMemoryExtractionCache();
    const guarded = withCache(withFallback(primary, fallback), cache, 'gpt-4o');

    const first = await guarded.extract(input);
    expect(first.provenance.fallbackFrom).toBe('openai');
    expect(cache.size).toBe(0);

    // 第二次调用应再次尝试远端，而不是命中降级结果。
    await guarded.extract(input);
    expect(primary.calls).toBe(2);
  });

  it('contentHash 相同时不同正文不得错误命中', async () => {
    const primary: ClaimExtractor & { calls: number } = {
      provider: 'openai', calls: 0,
      async extract(current) {
        primary.calls += 1;
        return { ...localResult, provenance: { ...localResult.provenance, provider: 'openai', inputHash: current.content } };
      },
    };
    const guarded = withCache(primary, new InMemoryExtractionCache(), 'gpt-4o');
    expect((await guarded.extract(input)).provenance.inputHash).toBe('# A\n');
    expect((await guarded.extract({ ...input, content: '# B\n' })).provenance.inputHash).toBe('# B\n');
    expect(primary.calls).toBe(2);
  });

  it('正常结果照旧缓存', async () => {
    const primary: ClaimExtractor & { calls: number } = {
      provider: 'openai',
      calls: 0,
      async extract() { primary.calls += 1; return { ...localResult, provenance: { ...localResult.provenance, provider: 'openai' } }; },
    };
    const cache = new InMemoryExtractionCache();
    const guarded = withCache(primary, cache, 'gpt-4o');
    await guarded.extract(input);
    await guarded.extract(input);
    expect(primary.calls).toBe(1);
    expect(cache.size).toBe(1);
  });

  it('容量有限且最近读取会刷新淘汰顺序', async () => {
    const cache = new InMemoryExtractionCache(2);
    await cache.set('a', localResult);
    await cache.set('b', localResult);
    expect(await cache.get('a')).toBe(localResult);
    await cache.set('c', localResult);
    expect(await cache.get('b')).toBeUndefined();
    expect(cache.size).toBe(2);
  });
});
