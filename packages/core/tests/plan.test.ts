import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan, computeInputsHash } from '@lintwiki/core/plan/build-plan';
import { sha256 } from '@lintwiki/core/markdown/scan';
import { SqliteStore } from '@lintwiki/storage/store';
import type { LintWikiConfig } from '@lintwiki/core/config/schema';

const directories: string[] = [];
async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-plan-'));
  directories.push(path);
  return path;
}
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

function source(title: string, item: string, target = 'topics/related'): string {
  return [
    '---', `title: ${title}`, `wiki_page: topics/${title.toLowerCase()}`, '---',
    `# ${title}`, '', '## 要点', `- ${item}`, '', `参见 [[${target}]]`, '',
  ].join('\n');
}

async function makeWorkspace(root: string, config?: Partial<LintWikiConfig>) {
  const sources = join(root, 'sources');
  const wiki = join(root, 'wiki');
  const state = join(root, '.lintwiki');
  await mkdir(sources, { recursive: true });
  await mkdir(wiki, { recursive: true });
  const parsed = parseConfig({ sources, wiki, ...config });
  const store = new SqliteStore({ filename: join(state, 'index.sqlite') });
  return { sources, wiki, store, config: parsed };
}

describe('增量预览 plan', () => {
  it('编译中新增裁决不混入当前计划输入哈希', async () => {
    const root = await tempDir();
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, '.lintwiki/adjudications.jsonl'), '');
    await writeFile(join(root, 'sources/a.md'), '# A\n\n## 要点\n- 内容\n');
    const store = new SqliteStore({ filename: join(root, '.lintwiki/index.sqlite') });
    let listCalls = 0;
    const original = store.listSources.bind(store);
    store.listSources = async () => {
      listCalls += 1;
      if (listCalls === 1) await writeFile(join(root, '.lintwiki/adjudications.jsonl'), '{bad json}\n');
      return original();
    };
    try {
      const plan = await buildPlan({ config: parseConfig({ sources: 'sources', wiki: 'wiki' }), store, baseDir: root });
      expect(plan.inputsHash).toBe(computeInputsHash({
        config: parseConfig({ sources: 'sources', wiki: 'wiki' }), baseDir: root,
        sourceHashes: plan.sourceHashes, adjudicationsHash: sha256('[]'),
      }));
    } finally { await store.close(); }
  });
  it('首次预览列出 create 页面与区块 diff，但不写 Markdown', async () => {
    const root = await tempDir();
    const ws = await makeWorkspace(root);
    await writeFile(join(ws.sources, 'a.md'), source('Alpha', '事实 A'));
    const beforeFiles = await readFile(join(ws.sources, 'a.md'), 'utf8');

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });

    expect(plan.pages).toHaveLength(1);
    expect(plan.pages[0]?.action).toBe('create');
    expect(plan.pages[0]?.pageKey).toBe('topics/alpha');
    expect(plan.pages[0]?.blocks.map((block) => block.blockKey)).toEqual(['summary', 'entries']);
    expect(plan.pages[0]?.blocks.every((block) => block.action === 'create')).toBe(true);
    expect(plan.inputsHash).toMatch(/^[a-f0-9]{64}$/);
    expect(plan.estimate.estimatedCostUsd).toBe(0);
    expect(plan.estimate.estimatedTokens).toBeGreaterThan(0);
    expect(await readFile(join(ws.sources, 'a.md'), 'utf8')).toBe(beforeFiles);
    expect(await (await import('node:fs/promises')).readdir(ws.wiki)).toEqual([]);
    expect(await ws.store.listSources()).toEqual([]);
    await ws.store.close();
  });

  it('只将变更来源映射的页面纳入 pages，其他页面不受影响', async () => {
    const root = await tempDir();
    const ws = await makeWorkspace(root);
    await writeFile(join(ws.sources, 'a.md'), source('Alpha', '旧事实'));
    await writeFile(join(ws.sources, 'b.md'), source('Beta', '稳定事实'));
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    expect(first.pages.map((page) => page.pageKey).sort()).toEqual(['topics/alpha', 'topics/beta']);

    // 索引源快照仅用于此测试构造既有 baseline 情形；计划本身不得 mutate store。
    await ws.store.upsertSource({
      path: 'a.md', contentHash: first.sourceHashes['a.md']!, size: 1, mtimeMs: 1,
      title: 'Alpha', pageKey: 'topics/alpha',
    });
    await ws.store.upsertSource({
      path: 'b.md', contentHash: first.sourceHashes['b.md']!, size: 1, mtimeMs: 1,
      title: 'Beta', pageKey: 'topics/beta',
    });
    // 「已入库」必须同时有页面记录与磁盘文件，才是真正的「已生成」状态；
    // 只有 sources 记录而 pages 表为空，意味着从未生成过，预览会重新生成它。
    for (const key of ['topics/alpha', 'topics/beta']) {
      await ws.store.upsertPage({ pageKey: key, path: `${key}.md`, contentHash: 'h', updatedAt: '2026-01-01T00:00:00.000Z' });
      await mkdir(join(ws.wiki, key, '..'), { recursive: true });
      await writeFile(join(ws.wiki, `${key}.md`), '# 已有页面\n');
    }
    await writeFile(join(ws.sources, 'a.md'), source('Alpha', '新事实'));

    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    expect(second.pages.map((page) => page.pageKey)).toEqual(['topics/alpha']);
    await ws.store.close();
  });

  it('同一输入计划稳定，来源或配置变化会使 inputsHash 改变', async () => {
    const root = await tempDir();
    const ws = await makeWorkspace(root);
    await writeFile(join(ws.sources, 'a.md'), source('Alpha', '事实 A'));

    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    const repeat = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    expect(repeat.inputsHash).toBe(first.inputsHash);
    expect(repeat.pages).toEqual(first.pages);

    await writeFile(join(ws.sources, 'a.md'), source('Alpha', '事实 B'));
    const changedSource = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    expect(changedSource.inputsHash).not.toBe(first.inputsHash);

    const config2 = parseConfig({ sources: ws.sources, wiki: ws.wiki, blockKeys: ['summary'] });
    const changedConfig = await buildPlan({ config: config2, store: ws.store, baseDir: root });
    expect(changedConfig.inputsHash).not.toBe(changedSource.inputsHash);
    await ws.store.close();
  });

  it('预览保存 plan 元数据但不 mutate source/page/block 索引', async () => {
    const root = await tempDir();
    const ws = await makeWorkspace(root);
    await writeFile(join(ws.sources, 'a.md'), source('Alpha', '事实 A'));

    const before = { sources: await ws.store.listSources(), pages: await ws.store.listPages() };
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    const after = { sources: await ws.store.listSources(), pages: await ws.store.listPages() };

    expect(after).toEqual(before);
    expect(await ws.store.getPlan(plan.id)).toMatchObject({ id: plan.id, inputsHash: plan.inputsHash, status: 'planned' });
    await ws.store.close();
  });

  it('已有页面无自动区块时标记 not_managed，不生成覆盖内容', async () => {
    const root = await tempDir();
    const ws = await makeWorkspace(root);
    await writeFile(join(ws.sources, 'a.md'), source('Alpha', '事实 A'));
    await mkdir(join(ws.wiki, 'topics'), { recursive: true });
    await writeFile(join(ws.wiki, 'topics', 'alpha.md'), '# 人工页面\n');

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    expect(plan.pages[0]?.action).toBe('skipped');
    expect(plan.pages[0]?.reason).toBe('not_managed');
    expect(plan.pages[0]?.blocks).toEqual([]);
    await ws.store.close();
  });

  it('手改过自动区块时预览报冲突，不生成覆盖内容', async () => {
    const root = await tempDir();
    const ws = await makeWorkspace(root, { pageMapping: { strategy: 'directory', frontmatterKey: 'wiki_page', explicit: {} } });
    await writeFile(join(ws.sources, 'note.md'), source('Note', '原始要点'));
    const { applySlice } = await import('@lintwiki/core/slice/apply');
    await applySlice({ config: ws.config, store: ws.store, baseDir: root });

    const pagePath = join(ws.wiki, 'note.md');
    const page = await readFile(pagePath, 'utf8');
    const manual = page.replace('- 原始要点（来源：`note.md:8`）', '- 我手动改过的要点。');
    expect(manual).not.toBe(page);
    await writeFile(pagePath, manual);
    await writeFile(join(ws.sources, 'note.md'), source('Note', '新要点'));

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
    const target = plan.pages[0];
    expect(target?.action).toBe('conflict');
    expect(target?.blocks.find((block) => block.blockKey === 'entries')?.action).toBe('conflict');
    expect(await readFile(pagePath, 'utf8')).toBe(manual);
    await ws.store.close();
  });

  it('一层入链页面计入检查范围但不进入待写入页面', async () => {
    const root = await tempDir();
    const ws = await makeWorkspace(root, { pageMapping: { strategy: 'directory', frontmatterKey: 'wiki_page', explicit: {} } });
    await writeFile(join(ws.sources, 'note.md'), source('Note', '要点'));
    await writeFile(join(ws.wiki, 'index.md'), '# 索引\n\n参见 [[note]]\n');
    await writeFile(join(ws.wiki, 'unrelated.md'), '# 无关页面\n');

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });

    expect(plan.pages.map((page) => page.pageKey)).toEqual(['note']);
    expect(plan.scope.checkedPageKeys).toContain('index');
    expect(plan.scope.checkedPageKeys).toContain('note');
    expect(plan.scope.uncheckedPages).toBe(1);
    await ws.store.close();
  });

  it('本地路径即使超过阈值也不要求成本确认，远端路径超过阈值要求确认', async () => {
    const root = await tempDir();
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, 'sources', 'a.md'), source('Alpha', '事实 A'));

    const localConfig = parseConfig({
      sources: join(root, 'sources'),
      wiki: join(root, 'wiki'),
      batch: { confirmAboveTokens: 1 },
    });
    const localStore = new SqliteStore({ filename: join(root, '.lintwiki', 'local.sqlite') });
    const localPlan = await buildPlan({ config: localConfig, store: localStore, baseDir: root });
    expect(localPlan.provider).toBe('local-deterministic');
    expect(localPlan.estimate.estimatedCostUsd).toBe(0);
    expect(localPlan.estimate.requiresConfirmation).toBe(false);
    await localStore.close();

    const remoteConfig = parseConfig({
      sources: join(root, 'sources'),
      wiki: join(root, 'wiki'),
      batch: { confirmAboveTokens: 1 },
      providers: { default: 'openai', model: 'gpt-4o-mini' },
    });
    const remoteStore = new SqliteStore({ filename: join(root, '.lintwiki', 'remote.sqlite') });
    const remotePlan = await buildPlan({ config: remoteConfig, store: remoteStore, baseDir: root });
    expect(remotePlan.estimate.requiresConfirmation).toBe(true);
    expect(remotePlan.estimate.estimatedCostUsd).toBeGreaterThan(0);
    await remoteStore.close();
  });
});
