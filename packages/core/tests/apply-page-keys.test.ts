import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { LintWikiError } from '@lintwiki/core/errors/codes';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-apply-page-keys-'));
  directories.push(root);
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, 'sources', 'a.md'), '# A\n\n- A 条目一\n');
  await writeFile(join(root, 'sources', 'b.md'), '# B\n\n- B 条目一\n');
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('逐页勾选应用（pageKeys）', () => {
  it('只写入勾选页，未勾选页的来源哈希不推进，下次预览仍出现未写入页', async () => {
    const { root, config, store } = await setup();
    try {
      const first = await buildPlan({ config, store, baseDir: root });
      const keys = first.pages.filter((page) => page.action === 'create').map((page) => page.pageKey).sort();
      expect(keys).toEqual(['a', 'b']);

      const result = await applyPlan({ config, store, planId: first.id, baseDir: root, pageKeys: ['a'] });
      expect(result.writtenFiles).toEqual(['a.md']);
      expect(result.skippedPages.some((page) => page.pageKey === 'b')).toBe(true);
      await expect(access(join(root, 'wiki', 'a.md'))).resolves.toBeUndefined();
      await expect(access(join(root, 'wiki', 'b.md'))).rejects.toThrow();

      // 撤销快照场景之外，来源 b 的索引哈希仍应是旧值（null/不存在），因此下次预览必须再次给出 b
      const sourceB = await store.getSource('b.md');
      expect(sourceB?.pageKey === null || sourceB?.pageKey === undefined).toBe(true);

      const second = await buildPlan({ config, store, baseDir: root });
      expect(second.pages.map((page) => page.pageKey)).toContain('b');
      expect(second.pages.map((page) => page.pageKey)).not.toContain('a');
    } finally {
      await store.close();
    }
  });

  it('空数组或不属于可写页面的 pageKeys 被拒绝，计划回到可审状态且不写文件', async () => {
    const { root, config, store } = await setup();
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      for (const bad of [[], ['not-in-plan']]) {
        await expect(applyPlan({ config, store, planId: plan.id, baseDir: root, pageKeys: bad })).rejects.toBeInstanceOf(LintWikiError);
        expect((await store.getPlan(plan.id))?.status).toBe('planned');
      }
      await expect(access(join(root, 'wiki', 'a.md'))).rejects.toThrow();
      // 拒绝后仍可正常完整应用
      const full = await applyPlan({ config, store, planId: plan.id, baseDir: root });
      expect(full.writtenFiles.sort()).toEqual(['a.md', 'b.md']);
      expect(await readFile(join(root, 'wiki', 'b.md'), 'utf8')).toContain('B 条目一');
    } finally {
      await store.close();
    }
  });
});
