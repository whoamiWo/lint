import { describe, expect, it } from 'vitest';
import type { ClaimExtractor, ExtractionInput, ExtractionResult } from '@lintwiki/core/ports/llm';
import { ProviderHttpError } from '../src/http';
import { withFallback } from '../src/fallback';

const input: ExtractionInput = {
  sourcePath: 'a.md', content: '# A\n', contentHash: 'h', promptVersion: 'claims-v1',
};

function fake(result: () => Promise<ExtractionResult>, provider: ClaimExtractor['provider'] = 'openai'): ClaimExtractor & { calls: number } {
  const extractor = {
    provider,
    calls: 0,
    async extract(): Promise<ExtractionResult> {
      extractor.calls += 1;
      return result();
    },
  };
  return extractor;
}

const ok: ExtractionResult = {
  claims: [],
  provenance: {
    provider: 'local-deterministic', model: null, promptVersion: 'claims-v1', inputHash: 'x', sourceHash: 'y',
    inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0,
  },
  usage: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
};

describe('回退策略（S7.44）', () => {
  it('401 属于配置错误，必须原样抛出而不是静默降级', async () => {
    const error = new ProviderHttpError(401, '模型服务返回 HTTP 401。');
    const fallback = fake(async () => ok);
    const guarded = withFallback(fake(async () => { throw error; }), fallback);
    await expect(guarded.extract(input)).rejects.toBe(error);
    expect(fallback.calls).toBe(0);
  });

  it('400 请求体错误同样不应降级', async () => {
    const error = new ProviderHttpError(400, '模型服务返回 HTTP 400。');
    const fallback = fake(async () => ok);
    await expect(withFallback(fake(async () => { throw error; }), fallback).extract(input)).rejects.toBe(error);
    expect(fallback.calls).toBe(0);
  });

  it('429 限流允许降级，不误报为配置失败（S7.164）', async () => {
    const fallback = fake(async () => ok);
    const result = await withFallback(fake(async () => { throw new ProviderHttpError(429, '模型服务返回 HTTP 429。'); }), fallback).extract(input);
    expect(result.provenance.fallbackFrom).toBe('openai');
    expect(fallback.calls).toBe(1);
  });

  it('503 是服务端临时故障，允许降级并标记来源', async () => {
    const fallback = fake(async () => ok);
    const result = await withFallback(fake(async () => { throw new ProviderHttpError(503, '模型服务返回 HTTP 503。'); }), fallback).extract(input);
    expect(result.provenance.fallbackFrom).toBe('openai');
    expect(fallback.calls).toBe(1);
  });

  it('回退也失败时，原始错误必须作为 cause 保留', async () => {
    const primary = new ProviderHttpError(503, '模型服务返回 HTTP 503。');
    const guarded = withFallback(
      fake(async () => { throw primary; }),
      fake(async () => { throw new Error('本地抽取失败。'); }),
    );
    await expect(guarded.extract(input)).rejects.toMatchObject({ cause: primary });
  });
});
