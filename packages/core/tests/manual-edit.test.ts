import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-manual-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }));
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('用户手动编辑 Wiki 后不被覆盖', () => {
  it('手动改了 entries 区块内容：本次跳过该页，磁盘内容保持用户版本', async () => {
    const { root, config, store } = await setup();
    try {
      await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条。\n');
      const first = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: first.id, baseDir: root });

      // 用户手动在 entries 区块里加一句自己的话。
      const pagePath = join(root, 'wiki', 'a.md');
      const before = await readFile(pagePath, 'utf8');
      const edited = before.replace('- 一条。', '- 一条。\n- 我手动加的说明。');
      await writeFile(pagePath, edited);

      // 来源也变了，触发重新生成。
      await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条。\n- 两条。\n');
      const second = await buildPlan({ config, store, baseDir: root });
      const page = second.pages.find((item) => item.pageKey === 'a');
      expect(page?.action).toBe('conflict');
      expect(page?.nextPageText).toBeNull();

      const result = await applyPlan({ config, store, planId: second.id, baseDir: root });
      expect(result.writtenFiles).toEqual([]);
      expect(await readFile(pagePath, 'utf8')).toBe(edited);
    } finally {
      await store.close();
    }
  });

  it('手动删掉区块标记：页面被判为未托管，不写入', async () => {
    const { root, config, store } = await setup();
    try {
      await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条。\n');
      const first = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: first.id, baseDir: root });

      const pagePath = join(root, 'wiki', 'a.md');
      // 用户把自动区块标记全删了，只留正文。
      await writeFile(pagePath, '# A\n\n我改成自己的笔记了。\n');

      await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条。\n- 两条。\n');
      const second = await buildPlan({ config, store, baseDir: root });
      const page = second.pages.find((item) => item.pageKey === 'a');
      expect(page?.action).toBe('skipped');
      expect(page?.reason).toBe('not_managed');

      await applyPlan({ config, store, planId: second.id, baseDir: root });
      expect(await readFile(pagePath, 'utf8')).toBe('# A\n\n我改成自己的笔记了。\n');
    } finally {
      await store.close();
    }
  });

  it('用户自己新建的页面不会被改写或删除', async () => {
    const { root, config, store } = await setup();
    try {
      const mine = join(root, 'wiki', '我的笔记.md');
      await writeFile(mine, '# 我的笔记\n\n完全手写的内容。\n');
      await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条。\n');

      const plan = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: plan.id, baseDir: root });

      expect(await readFile(mine, 'utf8')).toBe('# 我的笔记\n\n完全手写的内容。\n');
      expect(plan.pages.some((page) => page.pageKey === '我的笔记')).toBe(false);
    } finally {
      await store.close();
    }
  });
});
