import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { appendAdjudication, evidenceSnapshotHash } from '@lintwiki/core/adjudication/jsonl';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-adjudicate-'));
  directories.push(path);
  return path;
}
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

const noteSource = `---
title: 缓存决策
wiki_page: topics/cache
---
# 标题

## 决定
- 使用本地缓存。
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

async function applyOnce(ws: Awaited<ReturnType<typeof setup>>) {
  const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
  return applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });
}

/** 制造一条可定位的问题：去掉区块内的来源标注。 */
async function breakEvidence(ws: Awaited<ReturnType<typeof setup>>) {
  const pagePath = join(ws.wiki, 'topics', 'cache.md');
  const page = await readFile(pagePath, 'utf8');
  await writeFile(pagePath, page.replace('（来源：`cache.md:8`）', ''));
}

async function writeAdjudication(ws: Awaited<ReturnType<typeof setup>>, target: {
  fingerprint: string;
  ruleId: string;
  pageKey: string;
  blockKey: string | null;
  line: number;
  evidence: string;
}, decision: 'mute' | 'reject' | 'accept' | 'defer') {
  // 快照不含行号：与 apps/server/src/routes.ts 的裁决契约保持一致。
  // （行号漂移不应推翻用户的忽略/驳回决定。）
  const snapshot = evidenceSnapshotHash([
    target.ruleId,
    target.pageKey,
    target.blockKey ?? '',
    target.evidence,
  ]);
  const path = join(ws.root, '.lintwiki', 'adjudications.jsonl');
  let existing = '';
  try {
    existing = await readFile(path, 'utf8');
  } catch {
    existing = '';
  }
  await writeFile(path, appendAdjudication(existing, {
    id: `evt-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    targetType: 'issue',
    targetKey: target.fingerprint,
    decision,
    actor: 'local-user',
    note: '',
    evidenceSnapshotHash: snapshot,
    createdAt: new Date().toISOString(),
  }));
}

describe('裁决生效（P0-1）', () => {
  it('reject 后同一问题不再重新打开', async () => {
    const ws = await setup();
    await applyOnce(ws);
    await breakEvidence(ws);
    await applyOnce(ws);

    const target = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_MISSING');
    if (!target) throw new Error('需要一条 SOURCE_MISSING 用于测试');
    await writeAdjudication(ws, target, 'reject');

    await applyOnce(ws);
    const after = await ws.store.listIssues();
    expect(after.filter((issue) => issue.fingerprint === target.fingerprint && issue.status === 'open')).toHaveLength(0);
    await ws.store.close();
  });

  it('mute 后同一问题保持静默', async () => {
    const ws = await setup();
    await applyOnce(ws);
    await breakEvidence(ws);
    await applyOnce(ws);

    const target = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_MISSING');
    if (!target) throw new Error('需要一条 SOURCE_MISSING 用于测试');
    await writeAdjudication(ws, target, 'mute');

    await applyOnce(ws);
    const after = await ws.store.listIssues();
    expect(after.filter((issue) => issue.fingerprint === target.fingerprint && issue.status === 'open')).toHaveLength(0);
    await ws.store.close();
  });

  it('defer 不抑制问题，仍保持可见', async () => {
    const ws = await setup();
    await applyOnce(ws);
    await breakEvidence(ws);
    await applyOnce(ws);

    const target = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_MISSING');
    if (!target) throw new Error('需要一条 SOURCE_MISSING 用于测试');
    await writeAdjudication(ws, target, 'defer');

    await applyOnce(ws);
    const after = await ws.store.listIssues();
    expect(after.find((issue) => issue.fingerprint === target.fingerprint)?.status).toBe('open');
    await ws.store.close();
  });

  it('证据变化后裁决失效，问题重新打开', async () => {
    const ws = await setup();
    await applyOnce(ws);
    await breakEvidence(ws);
    await applyOnce(ws);

    const target = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_MISSING');
    if (!target) throw new Error('需要一条 SOURCE_MISSING 用于测试');
    await writeAdjudication(ws, target, 'mute');
    await applyOnce(ws);
    expect((await ws.store.listIssues()).filter((issue) => issue.status === 'open')).toHaveLength(0);

    // 让证据再次变化：条目从"使用本地缓存"改成别的内容且仍无来源。
    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    await writeFile(pagePath, page.replace('- 使用本地缓存。', '- 改成了另一条没有来源的结论。'));
    await applyOnce(ws);

    const reopened = (await ws.store.listIssues()).filter((issue) => issue.status === 'open');
    expect(reopened.length).toBeGreaterThan(0);
    await ws.store.close();
  });
});

describe('来源删除收敛（P0-2）', () => {
  it('删除来源后索引收敛，第二次预览不再重复报告', async () => {
    const ws = await setup();
    await applyOnce(ws);
    await rm(join(ws.sources, 'cache.md'));

    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(first.pages.some((page) => page.action === 'source_removed')).toBe(true);
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    expect(await ws.store.listSources()).toEqual([]);
    expect(await readFile(join(ws.wiki, 'topics', 'cache.md'), 'utf8')).toContain('使用本地缓存');

    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(second.pages.filter((page) => page.action === 'source_removed')).toEqual([]);
    expect(second.changedSources).toEqual([]);
    await ws.store.close();
  });

  it('删除来源产生 SOURCE_DELETED 问题并可定位', async () => {
    const ws = await setup();
    await applyOnce(ws);
    await rm(join(ws.sources, 'cache.md'));

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const deleted = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_DELETED');
    expect(deleted?.pageKey).toBe('topics/cache');
    expect(deleted?.sourcePath).toBe('cache.md');
    expect(deleted?.line).toBeGreaterThan(0);
    await ws.store.close();
  });
});

describe('未编译问题（P0-3）', () => {
  it('页面冲突时产生 PAGE_NOT_COMPILED', async () => {
    const ws = await setup();
    await applyOnce(ws);

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const page = await readFile(pagePath, 'utf8');
    await writeFile(pagePath, page.replace('- 使用本地缓存。（来源：`cache.md:8`）', '- 手动改过的内容。'));
    await writeFile(join(ws.sources, 'cache.md'), noteSource.replace('使用本地缓存', '使用内存缓存'));

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(plan.pages[0]?.action).toBe('conflict');
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const issues = await ws.store.listIssues();
    expect(issues.some((issue) => issue.ruleId === 'AUTO_BLOCK_CONFLICT')).toBe(true);
    expect(issues.some((issue) => issue.ruleId === 'PAGE_NOT_COMPILED')).toBe(true);
    await ws.store.close();
  });
});
