import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import type { StorePort } from '@lintwiki/core';
import { applySlice } from '@lintwiki/core/slice/apply';
import { SqliteStore } from '@lintwiki/storage/store';
import { SCHEMA_VERSION } from '@lintwiki/storage/schema';

const temporaryDirectories: string[] = [];

async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-s1-'));
  temporaryDirectories.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

const sourceText = [
  '---',
  'title: 缓存决策',
  'wiki_page: topics/cache',
  '---',
  '# 来源人工标题',
  '',
  '## 决定',
  '- 使用本地缓存。',
  '- 过期时间为十分钟。',
].join('\n');

describe('S1 垂直切片集成', () => {
  it('单页索引写入失败时回滚页面、区块和来源映射', async () => {
    const root = await tempDir();
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, 'sources', 'cache.md'), sourceText);
    const base = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'frontmatter', frontmatterKey: 'wiki_page' } });
    const failing = new Proxy(base as unknown as StorePort, {
      get(target, property) {
        if (property === 'upsertBlock') return async () => { throw new Error('block failure'); };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    try {
      await expect(applySlice({ config, store: failing, baseDir: root })).rejects.toThrow('读写文件时出错。');
      expect(await base.getPage('topics/cache')).toBeUndefined();
      expect(await base.listBlocks('topics/cache')).toEqual([]);
      expect(await base.listSources()).toEqual([]);
    } finally { await base.close(); }
  });

  it('source → auto blocks → SQLite 全链路，人工区保留且二次执行幂等', async () => {
    const root = await tempDir();
    const sources = join(root, 'sources');
    const wiki = join(root, 'wiki');
    const state = join(root, '.lintwiki');
    await mkdir(sources, { recursive: true });
    await mkdir(wiki, { recursive: true });
    await writeFile(join(sources, 'cache.md'), sourceText);

    const store = new SqliteStore({ filename: join(state, 'index.sqlite') });
    const config = parseConfig({
      sources,
      wiki,
      pageMapping: { strategy: 'frontmatter', frontmatterKey: 'wiki_page' },
    });

    const first = await applySlice({ config, store });
    expect(first.scanned).toBe(1);
    expect(first.createdPages).toEqual(['topics/cache']);
    expect(first.writtenFiles).toEqual(['topics/cache.md']);
    expect(first.skipped).toEqual([]);

    const pagePath = join(wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    expect(page).toContain('# 缓存决策');
    expect(page).toContain('<!-- wiki:auto:start key=summary -->');
    expect(page).toContain('<!-- wiki:auto:start key=entries -->');
    expect(page).toContain('使用本地缓存。（来源：`cache.md:8`）');
    expect(page).toContain('过期时间为十分钟。（来源：`cache.md:9`）');

    const manualPrefix = '# 缓存决策\n\n<!-- wiki:auto:start key=summary -->';
    expect(page.startsWith(manualPrefix)).toBe(true);
    const beforeSecond = Buffer.from(page);
    const second = await applySlice({ config, store });
    const afterSecond = Buffer.from(await readFile(pagePath));
    expect(second.changedSources).toEqual([]);
    expect(second.writtenFiles).toEqual([]);
    expect(afterSecond.compare(beforeSecond)).toBe(0);

    const sourcesInDb = await store.listSources();
    expect(sourcesInDb).toHaveLength(1);
    expect(sourcesInDb[0]?.pageKey).toBe('topics/cache');
    expect(sourcesInDb[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(await store.getSchemaVersion()).toBe(SCHEMA_VERSION);
    await store.close();
  });

  it('页面已存在但未托管时跳过，绝不覆盖人工内容', async () => {
    const root = await tempDir();
    const sources = join(root, 'sources');
    const wiki = join(root, 'wiki');
    await mkdir(sources, { recursive: true });
    await mkdir(join(wiki, 'topics'), { recursive: true });
    await writeFile(join(sources, 'cache.md'), sourceText);
    const manualPage = '# 我的页面\n\n这不是自动区块。\n';
    await writeFile(join(wiki, 'topics', 'cache.md'), manualPage);

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const config = parseConfig({ sources, wiki });
    const result = await applySlice({ config, store });

    expect(result.skipped).toEqual([{ path: 'cache.md', reason: 'not_managed' }]);
    expect(await readFile(join(wiki, 'topics', 'cache.md'), 'utf8')).toBe(manualPage);
    await store.close();
  });

  it('frontmatter 缺失时不猜 pageKey、不创建页面', async () => {
    const root = await tempDir();
    const sources = join(root, 'sources');
    const wiki = join(root, 'wiki');
    await mkdir(sources, { recursive: true });
    await mkdir(wiki, { recursive: true });
    await writeFile(join(sources, 'unmapped.md'), '# 没有映射\n');
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const config = parseConfig({ sources, wiki });
    const result = await applySlice({ config, store });

    expect(result.skipped).toEqual([{ path: 'unmapped.md', reason: 'unmapped' }]);
    expect(await readdir(wiki)).toEqual([]);
    await store.close();
  });

  it('SQLite 索引删除后可由 sources 重建，快照一致', async () => {
    const root = await tempDir();
    const sources = join(root, 'sources');
    const wiki = join(root, 'wiki');
    const dbPath = join(root, '.lintwiki', 'index.sqlite');
    await mkdir(sources, { recursive: true });
    await mkdir(wiki, { recursive: true });
    await writeFile(join(sources, 'cache.md'), sourceText);
    const config = parseConfig({ sources, wiki });

    const firstStore = new SqliteStore({ filename: dbPath });
    await applySlice({ config, store: firstStore });
    const before = await firstStore.listSources();
    await firstStore.close();
    await rm(dbPath, { force: true });

    const rebuiltStore = new SqliteStore({ filename: dbPath });
    await applySlice({ config, store: rebuiltStore });
    const after = await rebuiltStore.listSources();
    expect(after).toEqual(before);
    // 索引重建不能导致已存在页面被全页重写。
    expect(await readFile(join(wiki, 'topics', 'cache.md'), 'utf8')).toContain('来源：`cache.md:8`');
    await rebuiltStore.close();
  });

  it('先 scan 再 apply 时，未关联 pageKey 的来源仍会被合成', async () => {
    const root = await tempDir();
    const sources = join(root, 'sources');
    const wiki = join(root, 'wiki');
    await mkdir(sources, { recursive: true });
    await mkdir(wiki, { recursive: true });
    await writeFile(join(sources, 'cache.md'), sourceText);

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const config = parseConfig({ sources, wiki });

    const scanned = await applySlice({ config, store, mode: 'scan' });
    expect(scanned.scanned).toBe(1);
    expect((await store.listSources())[0]?.pageKey).toBeNull();

    const applied = await applySlice({ config, store });
    expect(applied.createdPages).toEqual(['topics/cache']);
    expect((await store.listSources())[0]?.pageKey).toBe('topics/cache');
    expect(await readFile(join(wiki, 'topics', 'cache.md'), 'utf8')).toContain('来源：`cache.md:8`');
    await store.close();
  });

  it('扫描模式只建索引，不写 Wiki', async () => {
    const root = await tempDir();
    const sources = join(root, 'sources');
    const wiki = join(root, 'wiki');
    await mkdir(sources, { recursive: true });
    await mkdir(wiki, { recursive: true });
    await writeFile(join(sources, 'cache.md'), sourceText);
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const config = parseConfig({ sources, wiki });
    const result = await applySlice({ config, store, mode: 'scan' });

    expect(result.writtenFiles).toEqual([]);
    expect(await readdir(wiki)).toEqual([]);
    expect((await store.listSources())).toHaveLength(1);
    await store.close();
  });
});
