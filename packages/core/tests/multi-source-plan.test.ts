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

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-multi-source-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'a.md'), '---\nwiki_page: topics/cache\n---\n# A\n\n## 要点\n- 来自 A 的要点。\n');
  await writeFile(join(root, 'sources', 'b.md'), '---\nwiki_page: topics/cache\n---\n# B\n\n## 要点\n- 来自 B 的要点。\n');
  return root;
}

describe('多个来源映射到同一页面', () => {
  it('合并成一个页面，后处理的来源不再覆盖先处理的', async () => {
    // 回归：逐来源顺序生成页面时，b.md 会整页覆盖 a.md 的内容，
    // 而且二次预览显示「无变更」，a.md 的条目永久丢失。
    const root = await workspace();
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    const plan = await buildPlan({ config, store, baseDir: root });
    expect(plan.pages).toHaveLength(1);
    expect(plan.pages[0]?.sourcePaths).toEqual(['a.md', 'b.md']);
    expect(plan.warnings.join(' ')).toContain('合并生成');

    await applyPlan({ config, store, planId: plan.id, baseDir: root });
    const text = await readFile(join(root, 'wiki', 'topics', 'cache.md'), 'utf8');
    expect(text).toContain('来自 A 的要点');
    expect(text).toContain('来自 B 的要点');
    expect(text).toContain('来源：`a.md`');
    expect(text).toContain('来源：`b.md`');

    const second = await buildPlan({ config, store, baseDir: root });
    expect(second.pages).toEqual([]);
    await store.close();
  });

  it('只改其中一个来源时，页面仍保留另一个来源的条目', async () => {
    const root = await workspace();
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    const first = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: first.id, baseDir: root });

    await writeFile(join(root, 'sources', 'a.md'), '---\nwiki_page: topics/cache\n---\n# A\n\n## 要点\n- 来自 A 的新要点。\n');
    const second = await buildPlan({ config, store, baseDir: root });
    expect(second.pages).toHaveLength(1);
    await applyPlan({ config, store, planId: second.id, baseDir: root });

    const text = await readFile(join(root, 'wiki', 'topics', 'cache.md'), 'utf8');
    expect(text).toContain('来自 A 的新要点');
    expect(text).not.toContain('来自 A 的要点。');
    expect(text).toContain('来自 B 的要点');
    await store.close();
  });

  it('候选结论按各自来源归属，不会记错页面或来源', async () => {
    const root = await workspace();
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    const plan = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: plan.id, baseDir: root });

    const claims = await store.listClaims('topics/cache');
    expect(claims.map((claim) => claim.sourcePath).sort()).toEqual(['a.md', 'b.md']);
    expect(claims.map((claim) => claim.text).sort()).toEqual(['来自 A 的要点。', '来自 B 的要点。']);
    await store.close();
  });

  it('删除其中一个来源时，保留页面并不丢另一个来源的内容', async () => {
    const root = await workspace();
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    const first = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: first.id, baseDir: root });

    await rm(join(root, 'sources', 'a.md'));
    const second = await buildPlan({ config, store, baseDir: root });
    expect(second.pages.some((page) => page.action === 'source_removed')).toBe(true);

    const text = await readFile(join(root, 'wiki', 'topics', 'cache.md'), 'utf8');
    expect(text).toContain('来自 B 的要点');
    expect(text).toContain('来自 A 的要点');
    await store.close();
  });
});
