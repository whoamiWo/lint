import { describe, expect, it } from 'vitest';
import { normalizeClaims, primaryEvidence } from '../src/claims/normalize';
import { persistNormalizedClaims } from '../src/claims/persist';
import type { ClaimRecord } from '../src/ports/store';
import type { ExtractionProvenance } from '../src/ports/llm';

const provenance: ExtractionProvenance = {
  provider: 'local-deterministic',
  model: 'm',
  promptVersion: 'v',
  inputHash: 'h',
  sourceHash: 's',
  inputTokens: 0,
  outputTokens: 0,
  estimatedCostUsd: 0,
};

describe('落库证据与 claimKey 依据的是同一条', () => {
  it('证据数组含多个来源时，persist 选择 claimKey 绑定的那条', async () => {
    // 回归：claimKey 用 evidence.find(sourcePath === input.sourcePath) 的那条（a.md:7），
    // persist 却落 evidence[0]（other.md:4），/api/claims 与冲突定位指向错误文件/行号。
    const sourceContent = ['1', '2', '3', '4', '5', '6', '- 使用 Redis 缓存', '8'].join('\n');
    const raw = {
      subject: 's',
      predicate: 'p',
      object: 'o',
      text: '使用 Redis 缓存',
      confidence: 0.9,
      evidence: [
        { sourcePath: 'other.md', startLine: 4, endLine: 4, quote: '4' },
        { sourcePath: 'a.md', startLine: 7, endLine: 7, quote: '使用 Redis 缓存' },
      ],
    };
    const normalized = normalizeClaims({ claims: [raw], sourcePath: 'a.md', sourceContent, provenance });
    expect(normalized.claims).toHaveLength(1);

    const stored: ClaimRecord[] = [];
    const store = {
      upsertClaims: async (_pageKey: string, _blockKey: string, records: ClaimRecord[]) => {
        stored.push(...records);
      },
      upsertProvenance: async () => undefined,
      // persist 不需要其余端口。
    } as unknown as Parameters<typeof persistNormalizedClaims>[0]['store'];

    await persistNormalizedClaims({
      store,
      pageKey: 'a',
      sourceContent,
      claims: normalized,
      provenance,
      usage: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
    });

    expect(stored).toHaveLength(1);
    expect(stored[0]?.sourcePath).toBe('a.md');
    expect(stored[0]?.startLine).toBe(7);
    expect(stored[0]?.claimKey).toBe(normalized.claims[0]?.claimKey);
    expect(primaryEvidence(normalized.claims[0]!)?.sourcePath).toBe('a.md');
  });
});
