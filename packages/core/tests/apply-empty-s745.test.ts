import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { SqliteStore } from '@lintwiki/storage';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('零写入的 apply（S7.45）', () => {
  it('计划没有任何可写页面时不因 wiki 目录缺失而失败', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s745-zero-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    // 默认 frontmatter 策略 + 没有 wiki_page → 全部未映射 → 计划为空。
    // 此时 wiki 目录还不存在（没有任何写入），阶段 B 的 repairIndex 不能因此失败。
    const config = parseConfig({ version: 1, sources: 'sources', wiki: 'wiki' });
    await writeFile(join(root, 'sources', 'note.md'), '# 笔记\n\n- 条目一\n');

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      expect(plan.pages).toEqual([]);
      const result = await applyPlan({ config, store, planId: plan.id, baseDir: root });
      expect(result.requiresDoctor).toBe(false);
      expect(result.indexUpdated).toBe(true);
    } finally {
      await store.close();
    }
  });

  it('noop 计划也收敛来源索引，下一次预览不重复变更', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s791-noop-'));
    directories.push(root);
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, 'sources', 'note.md'), '# 笔记\n\n- 条目一\n');
    await writeFile(join(root, 'wiki', 'note.md'), '# 笔记\n\n人工内容\n');
    const config = parseConfig({ version: 1, sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      expect(plan.pages.some((page) => page.pageKey === 'note')).toBe(true);
      const result = await applyPlan({ config, store, planId: plan.id, baseDir: root });
      expect(result.writtenFiles).toEqual([]);
      expect((await store.getSource('note.md'))?.pageKey).toBe('note');
      const next = await buildPlan({ config, store, baseDir: root });
      expect(next.changedSources).toEqual([]);
    } finally { await store.close(); }
  });
});
