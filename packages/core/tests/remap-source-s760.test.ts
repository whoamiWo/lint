import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '@lintwiki/storage';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';

describe('来源映射变化（S7.60）', () => {
  it('来源不变但改指向已有页面时立即生成新页面', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw60-'));
    await mkdir(join(root, 'sources')); await mkdir(join(root, 'wiki'));
    const source = '# S\n\n- source item\n';
    await writeFile(join(root, 'sources/a.md'), source);
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: ':memory:' });
    const first = await buildPlan({ config, store, baseDir: root });
    const a = first.pages.find((page) => page.pageKey === 'a')!;
    await store.upsertPage({ pageKey: 'a', path: 'a.md', contentHash: 'h', updatedAt: '1' });
    await store.upsertSource({ path: 'a.md', contentHash: first.sourceHashes['a.md']!, size: source.length, mtimeMs: 1, title: 'S', pageKey: 'a' });
    await writeFile(join(root, 'wiki/b.md'), '# B\n\n<!-- wiki:auto:start key=summary -->\nold\n<!-- wiki:auto:end key=summary -->\n<!-- wiki:auto:start key=entries -->\nold\n<!-- wiki:auto:end key=entries -->\n');
    await store.upsertPage({ pageKey: 'b', path: 'b.md', contentHash: 'h2', updatedAt: '1' });
    await store.upsertBlock({ pageKey: 'b', blockKey: 'summary', contentHash: 'missing-baseline' });
    await store.upsertBlock({ pageKey: 'b', blockKey: 'entries', contentHash: 'missing-baseline' });
    const moved = { ...config, pageMapping: { ...config.pageMapping, explicit: { 'a.md': 'b' } } };
    const second = await buildPlan({ config: moved, store, baseDir: root });
    expect(second.pages.some((page) => page.pageKey === 'b')).toBe(true);
    store.close();
  });
});
