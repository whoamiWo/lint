import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

const note = `---
wiki_page: topics/cache
---
# 缓存

## 决定
- 使用本地缓存。
- 十分钟过期。
`;

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-conflict-baseline-'));
  directories.push(root);
  const sources = join(root, 'sources');
  const wiki = join(root, 'wiki');
  await mkdir(sources, { recursive: true });
  await mkdir(wiki, { recursive: true });
  await writeFile(join(sources, 'cache.md'), note);
  const config = parseConfig({ sources, wiki });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, sources, wiki, config, store };
}

async function hashes(store: SqliteStore, pageKey: string): Promise<Record<string, string>> {
  const blocks = await store.listBlocks(pageKey);
  return Object.fromEntries(blocks.map((block) => [block.blockKey, block.contentHash]));
}

async function conflictAfterHandEdit() {
  const ws = await setup();
  const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
  await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });
  const baseline = await hashes(ws.store, 'topics/cache');

  const pagePath = join(ws.wiki, 'topics', 'cache.md');
  const page = await readFile(pagePath, 'utf8');
  await writeFile(pagePath, page.replace('使用本地缓存。', '使用本地缓存（我手改的）。'));
  await writeFile(join(ws.sources, 'cache.md'), note.replace('使用本地缓存。', '使用本地缓存（来源也改了）。'));

  const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
  return { ws, baseline, plan, pagePath };
}

describe('冲突页的基线不被 apply 静默覆盖（S7.182）', () => {
  it('apply 跳过冲突页，且基线保持上次成功写入的内容', async () => {
    const { ws, baseline, plan } = await conflictAfterHandEdit();

    expect(plan.pages).toHaveLength(1);
    expect(plan.pages[0]?.action).toBe('conflict');
    expect(plan.pages[0]?.blocks.find((block) => block.blockKey === 'entries')?.action).toBe('conflict');

    const result = await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });
    expect(result.writtenFiles).toEqual([]);
    expect(result.skippedPages.map((page) => page.reason)).toEqual(['conflict']);

    // 关键断言：repairIndex 会按磁盘重建 blocks，必须把冲突页的基线还原。
    expect(await hashes(ws.store, 'topics/cache')).toEqual(baseline);
    await ws.store.close();
  });

  it('apply 之后再次预览仍然是冲突，不会被静默清除', async () => {
    const { ws, plan } = await conflictAfterHandEdit();
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const again = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(again.pages[0]?.action).toBe('conflict');
    expect(again.pages[0]?.blocks.find((block) => block.blockKey === 'entries')?.action).toBe('conflict');
    await ws.store.close();
  });

  it('页面手改内容不会被当成新基线写进索引', async () => {
    const { ws, baseline, plan, pagePath } = await conflictAfterHandEdit();
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const page = await readFile(pagePath, 'utf8');
    expect(page).toContain('我手改的');
    const after = await hashes(ws.store, 'topics/cache');
    const editedHash = after['entries'];
    expect(editedHash).toBe(baseline['entries']);
    await ws.store.close();
  });

  it('非冲突页的基线在 apply 后照常更新', async () => {    const ws = await setup();
    await writeFile(join(ws.sources, 'other.md'), '---\nwiki_page: topics/other\n---\n# 其他\n\n- 第一版。\n');
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });
    const beforeOther = await hashes(ws.store, 'topics/other');

    await writeFile(join(ws.sources, 'other.md'), '---\nwiki_page: topics/other\n---\n# 其他\n\n- 第二版。\n');
    await writeFile(join(ws.sources, 'cache.md'), note.replace('使用本地缓存。', '使用本地缓存（来源改了）。'));
    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });

    const afterOther = await hashes(ws.store, 'topics/other');
    expect(afterOther['entries']).not.toBe(beforeOther['entries']);
    await ws.store.close();
  });

  it('冲突页的 claims 也不会被手改内容污染', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });
    const before = await ws.store.listClaims('topics/cache');
    expect(before.length).toBeGreaterThan(0);

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    // 手改时顺手贴了一条带来源标注的行：它不该进裁决索引，因为这一页并没有被确认写入。
    await writeFile(
      pagePath,
      page.replace('<!-- wiki:auto:end key=entries -->', '- 手改加的条目（来源：`fake.md:9`）\n<!-- wiki:auto:end key=entries -->'),
    );
    await writeFile(join(ws.sources, 'cache.md'), note.replace('使用本地缓存。', '使用本地缓存（来源改了）。'));

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(plan.pages[0]?.action).toBe('conflict');
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const after = await ws.store.listClaims('topics/cache');
    expect(after.map((claim) => claim.sourcePath)).not.toContain('fake.md');
    expect(after.map((claim) => claim.claimKey).sort()).toEqual(before.map((claim) => claim.claimKey).sort());
    await ws.store.close();
  });

  it('冲突页手改新增的自动区块不留下 blocks/provenance 记录', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    await writeFile(
      pagePath,
      page
        .replace('使用本地缓存。', '使用本地缓存（我手改的）。')
        .replace(
          '<!-- wiki:auto:end key=entries -->',
          '<!-- wiki:auto:end key=entries -->\n\n<!-- wiki:auto:start key=fake -->\n手改新增的一块\n<!-- wiki:auto:end key=fake -->',
        ),
    );
    await writeFile(join(ws.sources, 'cache.md'), note.replace('使用本地缓存。', '使用本地缓存（来源改了）。'));

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(plan.pages[0]?.action).toBe('conflict');
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const blocks = await ws.store.listBlocks('topics/cache');
    expect(blocks.map((block) => block.blockKey)).not.toContain('fake');
    const provenance = await ws.store.listProvenance('topics/cache');
    expect(provenance.map((record) => record.blockKey)).not.toContain('fake');
    await ws.store.close();
  });
});
