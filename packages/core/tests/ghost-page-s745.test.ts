import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

describe('删页后的索引收敛（S7.45）', () => {
  it('页面文件被删除后，pages 表不再保留幽灵行', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s745-ghost-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    const config = parseConfig({
      version: 1,
      sources: 'sources',
      wiki: 'wiki',
      pageMapping: { strategy: 'directory' },
    });
    await writeFile(join(root, 'sources', 'cache.md'), '# 缓存\n\n## 要点\n- 使用本地缓存。\n');

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: plan.id, baseDir: root });
      expect((await store.listPages()).map((page) => page.pageKey)).toEqual(['cache']);

      // 用户直接删除来源与 Wiki 页面（不做任何 apply 标记），再走一轮正常流程。
      await rm(join(root, 'sources', 'cache.md'));
      await rm(join(root, 'wiki', 'cache.md'));
      const next = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: next.id, baseDir: root });

      expect((await store.listPages()).map((page) => page.pageKey)).toEqual([]);
      expect(await store.listBlocks('cache')).toEqual([]);
      // 搜索不能命中已删除的页面。
      expect(await store.searchPages('"缓 存"')).toEqual([]);
    } finally {
      await store.close();
    }
  });
});
