import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { SqliteStore } from '@lintwiki/storage';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-s745-case-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  return root;
}

describe('pageKey 大小写碰撞（S7.45）', () => {
  it('frontmatter 指定的 Foo 与 foo 在大小写不敏感文件系统上不能各写一份', async () => {
    const root = await workspace();
    const config = parseConfig({
      version: 1,
      sources: 'sources',
      wiki: 'wiki',
      pageMapping: { strategy: 'frontmatter', frontmatterKey: 'wiki_page' },
    });
    // Windows / macOS 默认大小写不敏感：Foo.md 与 foo.md 是同一个文件，
    // 两个页面依次写入 → 后者覆盖前者，内容静默丢失。
    await writeFile(join(root, 'sources', 'a.md'), '---\nwiki_page: Foo\n---\n# A\n\n## 要点\n- 甲\n');
    await writeFile(join(root, 'sources', 'b.md'), '---\nwiki_page: foo\n---\n# B\n\n## 要点\n- 乙\n');

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      const pages = plan.pages.map((page) => page.pageKey);
      // 至少不能同时「创建」两个只差大小写的页面。
      expect(pages).not.toEqual(expect.arrayContaining(['Foo', 'foo']));
      expect(plan.warnings.join('\n')).toMatch(/大小写|Foo|foo/);
    } finally {
      await store.close();
    }
  });
});
