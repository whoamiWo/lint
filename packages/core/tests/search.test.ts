import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildMatchQuery, spaceCjk, hasCjk } from '../src/search/tokenize';
import { makeSnippet } from '../src/search/search';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { repairIndex } from '../src/recovery/repair-index';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('CJK 分词', () => {
  it('CJK 字符逐字分隔，ASCII 保持原样', () => {
    expect(spaceCjk('缓存十分钟')).toBe('缓 存 十 分 钟');
    expect(spaceCjk('使用 Redis 缓存')).toBe('使 用 Redis 缓 存');
  });

  it('识别是否含 CJK', () => {
    expect(hasCjk('缓存')).toBe(true);
    expect(hasCjk('Redis TTL')).toBe(false);
  });

  it('中文查询变成短语，保证相邻匹配', () => {
    expect(buildMatchQuery('缓存')).toBe('"缓 存"');
    expect(buildMatchQuery('十分钟')).toBe('"十 分 钟"');
  });

  it('英文查询保留原词并做引号包裹', () => {
    expect(buildMatchQuery('Redis')).toBe('"Redis"');
    expect(buildMatchQuery('ttl cache')).toBe('"ttl" "cache"');
  });

  it('空查询与纯符号查询返回 null', () => {
    expect(buildMatchQuery('')).toBeNull();
    expect(buildMatchQuery('   ')).toBeNull();
    expect(buildMatchQuery('***')).toBeNull();
  });

  it('查询里的引号按分隔符处理，不进入 FTS 语法（S7.45：不再拼接）', () => {
    // a"b 在索引里是两个相邻 token，查询也应是短语 "a b"；
    // 拼成 "ab" 会漏召回（索引里根本没有 ab 这个 token）。
    expect(buildMatchQuery('a"b')).toBe('"a b"');
    expect(buildMatchQuery('缓"存')).toBe('"缓 存"');
  });
});

describe('摘要生成', () => {
  it('围绕命中词截取并加省略号', () => {
    const raw = `${'甲'.repeat(200)}缓存十分钟过期${'乙'.repeat(200)}`;
    const snippet = makeSnippet(raw, '缓存', 40);
    expect(snippet).toContain('缓存');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('未命中时取开头', () => {
    const snippet = makeSnippet('短内容', '不存在', 96);
    expect(snippet).toBe('短内容');
  });
});

describe('全文搜索端到端', () => {
  async function prepared() {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-search-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, 'sources', 'cache.md'), '# 缓存策略\n\n## 要点\n- 使用 Redis 缓存十分钟过期。\n');
    await writeFile(join(root, 'sources', 'queue.md'), '# 队列设计\n\n## 要点\n- 消息队列要保证顺序。\n');
    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: plan.id, baseDir: root });
    return { root, config, store };
  }

  it('2 字中文查询命中', async () => {
    const { store } = await prepared();
    const hits = await store.searchPages(buildMatchQuery('缓存') as string);
    expect(hits.map((hit) => hit.pageKey)).toContain('cache');
    await store.close();
  });

  it('ASCII 查询大小写不敏感', async () => {
    const { store } = await prepared();
    const upper = await store.searchPages(buildMatchQuery('REDIS') as string);
    const lower = await store.searchPages(buildMatchQuery('redis') as string);
    expect(upper.map((hit) => hit.pageKey)).toEqual(lower.map((hit) => hit.pageKey));
    expect(upper.length).toBeGreaterThan(0);
    await store.close();
  });

  it('无结果返回空数组', async () => {
    const { store } = await prepared();
    expect(await store.searchPages(buildMatchQuery('不存在的词') as string)).toEqual([]);
    await store.close();
  });

  it('搜索结果是真实页面路径', async () => {
    const { store } = await prepared();
    const hits = await store.searchPages(buildMatchQuery('队列') as string);
    expect(hits[0]?.path).toBe('queue.md');
    await store.close();
  });

  it('doctor --recover 重建后搜索仍可用', async () => {
    const { root, config, store } = await prepared();
    await store.close();
    await rm(join(root, '.lintwiki', 'index.sqlite'), { force: true });

    const rebuilt = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await repairIndex({ config, store: rebuilt, baseDir: root });
    const hits = await rebuilt.searchPages(buildMatchQuery('缓存') as string);
    expect(hits.map((hit) => hit.pageKey)).toContain('cache');
    await rebuilt.close();
  });

  it('删除 index.sqlite 后仅靠 preview + apply 就能恢复搜索', async () => {
    // recovery.md 承诺：索引可丢弃，重新 preview/apply 即可重建。
    // 页面没变化时 apply 不会重写文件，这条路径曾经漏掉 FTS 重建。
    const { root, config, store } = await prepared();
    await store.close();
    await rm(join(root, '.lintwiki', 'index.sqlite'), { force: true });

    const reopened = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config, store: reopened, baseDir: root });
    const applied = await applyPlan({ config, store: reopened, planId: plan.id, baseDir: root });
    expect(applied.writtenFiles).toEqual([]);

    const hits = await reopened.searchPages(buildMatchQuery('缓存') as string);
    expect(hits.map((hit) => hit.pageKey)).toContain('cache');
    expect((await reopened.searchPages(buildMatchQuery('顺序') as string)).length).toBeGreaterThan(0);
    expect((await reopened.listPages()).length).toBeGreaterThan(0);
    await reopened.close();
  });

  it('重新 apply 后旧内容不再命中', async () => {
    const { root, config, store } = await prepared();
    expect((await store.searchPages(buildMatchQuery('顺序') as string)).length).toBeGreaterThan(0);

    await writeFile(join(root, 'sources', 'queue.md'), '# 队列设计\n\n## 要点\n- 消息队列改为至少一次投递。\n');
    const plan = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: plan.id, baseDir: root });

    expect(await store.searchPages(buildMatchQuery('顺序') as string)).toEqual([]);
    expect((await store.searchPages(buildMatchQuery('投递') as string)).length).toBeGreaterThan(0);
    await store.close();
  });
});

describe('S7.194 搜索摘要定位', () => {
  it('多个查询词时围绕正文最靠前的命中词截取，而不是只看第一个查询词', () => {
    const raw = `${'铺垫'.repeat(40)}Redis ${'后续'.repeat(40)}缓存`;
    const snippet = makeSnippet(raw, '缓存 Redis', 40);
    expect(snippet).toContain('Redis');
  });
});
