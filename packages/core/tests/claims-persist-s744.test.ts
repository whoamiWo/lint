import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeClaims } from '../src/claims/normalize';
import { persistNormalizedClaims } from '../src/claims/persist';
import { SqliteStore } from '@lintwiki/storage/store';
import type { LlmProviderName } from '../src/ports/llm';

const roots: string[] = [];
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'lintwiki-persist-s744-'));
  roots.push(root);
  return root;
}
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

const provenance = {
  provider: 'local-deterministic' as LlmProviderName,
  model: null, promptVersion: 'claims-v1', inputHash: 'h', sourceHash: 'h',
  inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0,
};
const usage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };

describe('候选落库收敛（S7.44）', () => {
  it('同一来源再次抽取时，该来源旧行号记录被收敛而不是叠加', async () => {
    const root = tempRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const first = normalizeClaims({
        claims: [{ subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。', evidence: [{ sourcePath: 'notes/a.md', startLine: 3, endLine: 3, quote: '使用 Redis 缓存。' }] }],
        sourcePath: 'notes/a.md',
        sourceContent: '# T\n\n使用 Redis 缓存。\n',
        provenance,
      });
      await persistNormalizedClaims({ store, pageKey: 'topics/cache', sourcePath: 'notes/a.md', sourceContent: '# T\n\n使用 Redis 缓存。\n', claims: first, provenance, usage });
      expect(await store.listClaims('topics/cache')).toHaveLength(1);

      const second = normalizeClaims({
        claims: [{ subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。', evidence: [{ sourcePath: 'notes/a.md', startLine: 4, endLine: 4, quote: '使用 Redis 缓存。' }] }],
        sourcePath: 'notes/a.md',
        sourceContent: '# T\n\n插一行。\n使用 Redis 缓存。\n',
        provenance,
      });
      await persistNormalizedClaims({ store, pageKey: 'topics/cache', sourcePath: 'notes/a.md', sourceContent: '# T\n\n插一行。\n使用 Redis 缓存。\n', claims: second, provenance, usage });

      const rows = await store.listClaims('topics/cache');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.startLine).toBe(4);
    } finally {
      await store.close();
    }
  });

  it('不同来源的记录互不影响：b.md 的记录不能被 a.md 的落库清掉', async () => {
    const root = tempRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      for (const [source, text] of [['notes/a.md', '甲。'], ['notes/b.md', '乙。']] as const) {
        const claims = normalizeClaims({
          claims: [{ subject: '主题', predicate: '说明', object: text, text, evidence: [{ sourcePath: source, startLine: 1, endLine: 1, quote: text }] }],
          sourcePath: source,
          sourceContent: `${text}\n`,
          provenance,
        });
        await persistNormalizedClaims({ store, pageKey: 'topics/t', sourcePath: source, sourceContent: `${text}\n`, claims, provenance, usage });
      }
      const rows = await store.listClaims('topics/t');
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.sourcePath).sort()).toEqual(['notes/a.md', 'notes/b.md']);
    } finally {
      await store.close();
    }
  });

  it('主证据必须来自本次抽取的来源，而不是证据数组里碰巧的第一条', async () => {
    const root = tempRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const claims = normalizeClaims({
        claims: [{
          subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。',
          evidence: [
            { sourcePath: 'other/c.md', startLine: 1, endLine: 1, quote: '无关。' },
            { sourcePath: 'notes/a.md', startLine: 3, endLine: 3, quote: '使用 Redis 缓存。' },
          ],
        }],
        sourcePath: 'notes/a.md',
        sourceContent: '# T\n\n使用 Redis 缓存。\n',
        provenance,
      });
      await persistNormalizedClaims({ store, pageKey: 'topics/cache', sourcePath: 'notes/a.md', sourceContent: '# T\n\n使用 Redis 缓存。\n', claims, provenance, usage });
      const rows = await store.listClaims('topics/cache');
      expect(rows[0]?.sourcePath).toBe('notes/a.md');
      expect(rows[0]?.startLine).toBe(3);
    } finally {
      await store.close();
    }
  });
});
