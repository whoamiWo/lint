import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import { LintWikiError } from '@lintwiki/core/errors/codes';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-apply-'));
  directories.push(path);
  return path;
}
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));
});

const noteSource = `---
title: 缓存决策
wiki_page: topics/cache
---
# 人工标题

## 决定
- 使用本地缓存。
- 十分钟过期。

## 人工备注
这里必须原样保留。
`;

async function setup() {
  const root = await tempDir();
  const sources = join(root, 'sources');
  const wiki = join(root, 'wiki');
  await mkdir(sources, { recursive: true });
  await mkdir(wiki, { recursive: true });
  await writeFile(join(sources, 'cache.md'), noteSource);
  const config = parseConfig({ sources, wiki });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, sources, wiki, config, store };
}

describe('apply 安全写入', () => {
  it('应用后写入页面、更新索引与 baseline，再预览为 noop', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    const result = await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    expect(result.writtenFiles).toEqual(['topics/cache.md']);
    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    expect(page).toContain('使用本地缓存。（来源：`cache.md:8`）');

    const blocks = await ws.store.listBlocks('topics/cache');
    expect(blocks.map((block) => block.blockKey).sort()).toEqual(['entries', 'summary']);
    expect(await ws.store.listSources()).toHaveLength(1);
    expect((await ws.store.getPlan(plan.id))?.status).toBe('applied');

    const again = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(again.pages).toEqual([]);
    expect(again.changedSources).toEqual([]);
    await ws.store.close();
  });

  it('并发 apply 只有一个请求能原子抢占计划', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    const results = await Promise.allSettled([
      applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root }),
      applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected).toMatchObject({ reason: { code: 'PLAN_ALREADY_APPLIED' } });
    expect((await ws.store.getPlan(plan.id))?.status).toBe('applied');
    await ws.store.close();
  });

  it('来源在写入前漂移时 PLAN_STALE 且零写入', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    const originalClaimPlan = ws.store.claimPlan.bind(ws.store);
    ws.store.claimPlan = async (id) => {
      const claimed = await originalClaimPlan(id);
      if (claimed) await writeFile(join(ws.sources, 'cache.md'), `${noteSource}- 漂移。\n`);
      return claimed;
    };
    await expect(applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root }))
      .rejects.toMatchObject({ code: 'PLAN_STALE' });
    expect(await readdir(join(ws.wiki))).toEqual([]);
    await ws.store.close();
  });

  it('plan 之后来源被修改时拒绝并零写入', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await writeFile(join(ws.sources, 'cache.md'), `${noteSource}- 新增一条。\n`);

    await expect(
      applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root }),
    ).rejects.toThrowError(LintWikiError);

    expect(await readdir(join(ws.wiki))).toEqual([]);
    expect((await ws.store.getPlan(plan.id))?.status).toBe('stale');
    expect(await ws.store.listPages()).toEqual([]);
    await ws.store.close();
  });

  it('plan 之后页面被手动修改时拒绝并零写入', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    await writeFile(pagePath, `${page}\n手工追加一行。\n`);
    await writeFile(join(ws.sources, 'cache.md'), noteSource.replace('十分钟过期', '十五分钟过期'));

    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await writeFile(pagePath, `${page}\n第二次手工修改。\n`);

    await expect(
      applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root }),
    ).rejects.toThrowError(/文件在预览之后又被修改过/);

    expect(await readFile(pagePath, 'utf8')).toContain('第二次手工修改');
    expect(await readFile(pagePath, 'utf8')).not.toContain('十五分钟过期');
    await ws.store.close();
  });

  it('手改过区块时不覆盖，并产出可定位的冲突问题', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    const manual = page.replace('- 使用本地缓存。（来源：`cache.md:8`）', '- 我改成了内存缓存。');
    await writeFile(pagePath, manual);
    await writeFile(join(ws.sources, 'cache.md'), noteSource.replace('十分钟过期', '二十分钟过期'));

    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    const result = await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });

    expect(result.writtenFiles).toEqual([]);
    expect(await readFile(pagePath, 'utf8')).toBe(manual);
    const issues = await ws.store.listIssues();
    const conflict = issues.find((issue) => issue.ruleId === 'AUTO_BLOCK_CONFLICT');
    expect(conflict?.pageKey).toBe('topics/cache');
    expect(conflict?.blockKey).toBe('entries');
    expect(conflict?.line).toBeGreaterThan(0);
    const third = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(third.changedSources).toEqual([{ path: 'cache.md', kind: 'modified' }]);
    expect(third.changedSources).toEqual([{ path: 'cache.md', kind: 'modified' }]);
    await runLintSuite({ config: ws.config, store: ws.store, baseDir: ws.root, planPages: third.pages });
    const after = await ws.store.listIssues();
    expect(after.find((issue) => issue.ruleId === 'PAGE_NOT_COMPILED')?.status).toBe('open');
    expect(after.find((issue) => issue.ruleId === 'AUTO_BLOCK_CONFLICT')?.status).toBe('open');
    await ws.store.close();
  });

  it('同一 plan 重复 apply 被拒绝且不重放', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    await expect(
      applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root }),
    ).rejects.toThrowError(/已经应用/);
    await ws.store.close();
  });

  it('问题重复出现不新增记录，消失后标记 resolved', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });
    expect(await ws.store.listIssues()).toEqual([]);

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const cleanPage = await readFile(pagePath, 'utf8');

    // 人为去掉来源标注，模拟人工编辑导致的证据缺失。
    const withoutSource = cleanPage.replace('（来源：`cache.md:8`）', '');
    expect(withoutSource).not.toBe(cleanPage);
    await writeFile(pagePath, withoutSource);

    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });
    const missing = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_MISSING');
    expect(missing?.status).toBe('open');
    expect(missing?.line).toBeGreaterThan(0);

    // 重复运行不新增同指纹记录。
    const third = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: third.id, baseDir: ws.root });
    expect((await ws.store.listIssues()).filter((issue) => issue.ruleId === 'SOURCE_MISSING')).toHaveLength(1);

    // 恢复后问题应 resolved。
    await writeFile(pagePath, cleanPage);
    const fourth = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: fourth.id, baseDir: ws.root });
    const resolved = (await ws.store.listIssues()).find((issue) => issue.id === missing?.id);
    expect(resolved?.status).toBe('resolved');
    await ws.store.close();
  });

  it('muted 问题在后续运行中保持静默', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const cleanPage = await readFile(pagePath, 'utf8');
    await writeFile(pagePath, cleanPage.replace('（来源：`cache.md:8`）', ''));
    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });

    const anyIssue = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_MISSING');
    expect(anyIssue).toBeDefined();
    if (!anyIssue) throw new Error('缺少测试用问题');
    await ws.store.setIssueStatus(anyIssue.id, 'muted');

    // 再改一处内容，触发下一轮 Lint。
    await writeFile(pagePath, `${cleanPage.replace('（来源：`cache.md:8`）', '')}\n手工追加\n`);
    const third = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: third.id, baseDir: ws.root });

    const after = (await ws.store.listIssues()).find((issue) => issue.id === anyIssue.id);
    expect(after?.status).toBe('muted');
    await ws.store.close();
  });

  it('写入使用原子替换，目录内不残留临时文件', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const files = await readdir(join(ws.wiki, 'topics'));
    expect(files).toEqual(['cache.md']);
    await ws.store.close();
  });
});
