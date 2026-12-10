import { describe, expect, it, afterEach, vi } from 'vitest';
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
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

const provenance = {
  provider: 'local-deterministic' as LlmProviderName,
  model: null, promptVersion: 'claims-v1', inputHash: 'h', sourceHash: 'h',
  inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0,
};
const usage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };

describe('多来源来源追踪（S7.160）', () => {
  it('同页不同来源不会相互覆盖模型与降级记录', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    for (const [sourcePath, text, model] of [['a.md', '甲。', 'model-a'], ['b.md', '乙。', 'model-b']] as const) {
      const claims = normalizeClaims({
        claims: [{ subject: '主题', predicate: '说明', object: text, text, evidence: [{ sourcePath, startLine: 1, endLine: 1, quote: text }] }],
        sourcePath, sourceContent: `${text}\n`, provenance,
      });
      await persistNormalizedClaims({
        store, pageKey: 'p', sourcePath, sourceContent: `${text}\n`, claims,
        provenance: { ...provenance, provider: 'local-deterministic', fallbackFrom: 'openai', inputHash: model }, usage,
      });
    }
    const rows = await store.listProvenance('p');
    expect(rows.map((row) => [row.sourcePath, row.inputHash, row.fallbackFrom])).toEqual([
      ['a.md', 'model-a', 'openai'], ['b.md', 'model-b', 'openai'],
    ]);
    await store.close();
  });
});

describe('部分无效抽取不清空旧结论（S7.167）', () => {
  it('一条伪造证据也拒绝覆盖全部旧结论', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    const sourceContent = '旧结论。\n新结论。\n';
    const raw = (text: string, line: number, quote = text) => ({
      subject: 'S', predicate: 'P', object: text, text,
      evidence: [{ sourcePath: 'a.md', startLine: line, endLine: line, quote }],
    });
    const first = normalizeClaims({
      claims: [raw('旧结论。', 1), raw('新结论。', 2)], sourcePath: 'a.md', sourceContent, provenance,
    });
    await persistNormalizedClaims({ store, pageKey: 'p', sourcePath: 'a.md', sourceContent, claims: first, provenance, usage });
    const partial = normalizeClaims({
      claims: [raw('新结论。', 2), raw('伪造。', 1, '原文不存在')], sourcePath: 'a.md', sourceContent, provenance,
    });
    expect(partial.claims).toHaveLength(1);
    await expect(persistNormalizedClaims({
      store, pageKey: 'p', sourcePath: 'a.md', sourceContent, claims: partial, provenance, usage,
    })).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    expect((await store.listClaims('p')).map((claim) => claim.text).sort()).toEqual(['新结论。', '旧结论。']);
    await store.close();
  });
});

describe('无效抽取不清空旧结论（S7.159）', () => {
  it('全部证据伪造时拒绝替换并保留原 claims', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    const sourceContent = '旧结论。\n';
    const claims = normalizeClaims({
      claims: [{ subject: '主题', predicate: '说明', object: '旧', text: '旧结论。', evidence: [{ sourcePath: 'a.md', startLine: 1, endLine: 1, quote: '旧结论。' }] }],
      sourcePath: 'a.md', sourceContent, provenance,
    });
    await persistNormalizedClaims({ store, pageKey: 'p', sourcePath: 'a.md', sourceContent, claims, provenance, usage });
    const invalid = normalizeClaims({
      claims: [{ subject: '主题', predicate: '说明', object: '假', text: '伪造。', evidence: [{ sourcePath: 'a.md', startLine: 1, endLine: 1, quote: '原文不存在' }] }],
      sourcePath: 'a.md', sourceContent, provenance,
    });
    expect(invalid.claims).toHaveLength(0);
    await expect(persistNormalizedClaims({
      store, pageKey: 'p', sourcePath: 'a.md', sourceContent, claims: invalid, provenance, usage,
    })).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    expect((await store.listClaims('p')).map((claim) => claim.text)).toEqual(['旧结论。']);
    await store.close();
  });
});

describe('claims 与 provenance 事务（S7.158）', () => {
  it('来源追踪失败时回滚新 claims 并保留旧版本', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    const sourceContent = '旧结论。\n';
    const oldClaims = normalizeClaims({
      claims: [{ subject: '主题', predicate: '说明', object: '旧', text: '旧结论。', evidence: [{ sourcePath: 'a.md', startLine: 1, endLine: 1, quote: '旧结论。' }] }],
      sourcePath: 'a.md', sourceContent, provenance,
    });
    await persistNormalizedClaims({ store, pageKey: 'p', sourcePath: 'a.md', sourceContent, claims: oldClaims, provenance, usage });
    const newContent = '新结论。\n';
    const newClaims = normalizeClaims({
      claims: [{ subject: '主题', predicate: '说明', object: '新', text: '新结论。', evidence: [{ sourcePath: 'a.md', startLine: 1, endLine: 1, quote: '新结论。' }] }],
      sourcePath: 'a.md', sourceContent: newContent, provenance,
    });
    vi.spyOn(store, 'upsertProvenance').mockRejectedValueOnce(new Error('injected provenance failure'));
    await expect(persistNormalizedClaims({
      store, pageKey: 'p', sourcePath: 'a.md', sourceContent: newContent, claims: newClaims,
      provenance: { ...provenance, inputHash: 'new' }, usage,
    })).rejects.toThrow('injected provenance failure');
    expect((await store.listClaims('p')).map((claim) => claim.text)).toEqual(['旧结论。']);
    expect((await store.listProvenance('p'))[0]?.inputHash).toBe('h');
    await store.close();
  });
});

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
