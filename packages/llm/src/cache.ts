import { createHash } from 'node:crypto';
import type { ClaimExtractor, ExtractionInput, ExtractionResult } from '@lintwiki/core/ports/llm';

export interface ExtractionCache {
  get(key: string): Promise<ExtractionResult | undefined>;
  set(key: string, value: ExtractionResult): Promise<void>;
}

export class InMemoryExtractionCache implements ExtractionCache {
  readonly #store = new Map<string, ExtractionResult>();

  async get(key: string): Promise<ExtractionResult | undefined> {
    return this.#store.get(key);
  }

  async set(key: string, value: ExtractionResult): Promise<void> {
    this.#store.set(key, value);
  }

  get size(): number {
    return this.#store.size;
  }
}

/**
 * 缓存键：provider + model + prompt 版本 + 声明的来源哈希 + 实际正文哈希。
 * 不含时间与随机值，保证同输入命中同一键；模型或提示词变化会自动失效。
 */
export function cacheKeyFor(input: ExtractionInput, provider: string, model: string | undefined): string {
  return createHash('sha256')
    .update([provider, input.model ?? model ?? '', input.promptVersion, input.contentHash, input.sourcePath].join('\u0000'))
    .update('\u0000').update(input.content)
    .digest('hex');
}

/** 命中缓存时不发请求；未命中则调用底层并回填。 */
export function withCache(extractor: ClaimExtractor, cache: ExtractionCache, model?: string): ClaimExtractor {
  return {
    provider: extractor.provider,
    async extract(input: ExtractionInput): Promise<ExtractionResult> {
      const key = cacheKeyFor(input, extractor.provider, model);
      const cached = await cache.get(key);
      if (cached) return cached;
      const result = await extractor.extract(input);
      // 降级结果（fallbackFrom 有值）不能存进主 provider 的键：
      // 否则主模型恢复后仍会命中本地结果，缓存把一次故障变成永久降级。
      if (result.provenance.fallbackFrom === undefined) await cache.set(key, result);
      return result;
    },
  };
}
