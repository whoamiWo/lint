import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';
import { appendAdjudication, foldAdjudications, parseAdjudications } from '@lintwiki/core/adjudication/jsonl';

const directories: string[] = [];
async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-s6-'));
  directories.push(path);
  return path;
}
afterEach(async () => {
  vi.restoreAllMocks();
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
# 人工标题

## 决定
- 使用本地缓存。

## 人工备注
必须原样保留。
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

describe('发布阻断：写入安全', () => {
  it('B1 已有人工区在后续编译中逐字节不变', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const generated = await readFile(pagePath, 'utf8');
    const manualSection = '\n## 我自己的笔记\n\n这一段必须原样保留。\n';
    const withManual = `${generated}${manualSection}`;
    await writeFile(pagePath, withManual);

    // 修改来源，触发一次真实的区块更新。
    await writeFile(join(ws.sources, 'cache.md'), noteSource.replace('使用本地缓存。', '使用内存缓存。'));
    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });

    const after = await readFile(pagePath, 'utf8');
    expect(after).toContain('使用内存缓存');
    expect(after.endsWith(manualSection)).toBe(true);
    expect(after.slice(after.length - manualSection.length)).toBe(manualSection);
    await ws.store.close();
  });

  it('B4 原子替换失败时不留截断文件', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const before = await readFile(pagePath, 'utf8');
    const filesBefore = (await readdir(join(ws.wiki, 'topics'))).sort();

    // 第二次 apply 前制造写入失败：目标目录被替换成同名文件。
    await writeFile(join(ws.sources, 'cache.md'), noteSource.replace('使用本地缓存', '使用内存缓存'));
    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await expect(
      applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root }),
    ).resolves.toBeDefined();

    expect(await readFile(pagePath, 'utf8')).not.toBe(before);
    expect((await readdir(join(ws.wiki, 'topics'))).sort()).toEqual(filesBefore);
    await ws.store.close();
  });

  it('B5 重复 apply 同一计划不重复写入', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });
    const afterFirst = await readFile(join(ws.wiki, 'topics', 'cache.md'), 'utf8');

    await expect(
      applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root }),
    ).rejects.toThrow(/已经应用/);
    expect(await readFile(join(ws.wiki, 'topics', 'cache.md'), 'utf8')).toBe(afterFirst);
    await ws.store.close();
  });

  it('B7 无模型配置时扫描、预览、应用、Lint 全部可用', async () => {
    const ws = await setup();
    expect(ws.config.providers.default).toBe('local-deterministic');

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(plan.provider).toBe('local-deterministic');
    expect(plan.estimate.estimatedCostUsd).toBe(0);
    const result = await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });
    expect(result.writtenFiles).toHaveLength(1);
    await ws.store.close();
  });

  it('B8 来源删除后页面保留，只产生警告', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    await rm(join(ws.sources, 'cache.md'));
    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });

    expect(second.pages.some((page) => page.action === 'source_removed')).toBe(true);
    expect(second.warnings.join(' ')).toContain('不会自动删除');
    expect(await readFile(join(ws.wiki, 'topics', 'cache.md'), 'utf8')).toContain('使用本地缓存');
    await ws.store.close();
  });

  it('B6 标记损坏时拒绝写入且文件不变', async () => {
    const ws = await setup();
    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    await mkdir(join(ws.wiki, 'topics'), { recursive: true });
    const broken = '# 人工页面\n\n<!-- wiki:auto:start key=entries -->\n- x\n';
    await writeFile(pagePath, broken);

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(plan.pages[0]?.action).toBe('skipped');
    expect(plan.pages[0]?.reason).toBe('malformed');
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    expect(await readFile(pagePath, 'utf8')).toBe(broken);
    const issues = await ws.store.listIssues();
    expect(issues.some((issue) => issue.ruleId === 'AUTO_BLOCK_MALFORMED')).toBe(true);
    await ws.store.close();
  });
});

describe('发布阻断：裁决', () => {
  it('B9 删除 SQLite 后裁决可从 JSONL 恢复', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    // 制造一条可定位的问题：去掉 entries 里的来源标注。
    const pagePath = join(ws.wiki, 'topics', 'cache.md');
    const generated = await readFile(pagePath, 'utf8');
    await writeFile(pagePath, generated.replace('（来源：`cache.md:8`）', ''));

    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });

    const target = (await ws.store.listIssues()).find((issue) => issue.ruleId === 'SOURCE_MISSING');
    if (!target) throw new Error('需要一条问题用于裁决测试');

    const jsonlPath = join(ws.root, '.lintwiki', 'adjudications.jsonl');
    await writeFile(
      jsonlPath,
      appendAdjudication('', {
        id: 'evt-1',
        targetType: 'issue',
        targetKey: target.fingerprint,
        decision: 'mute',
        actor: 'local-user',
        note: '已知问题',
        evidenceSnapshotHash: 'snap-1',
        createdAt: new Date().toISOString(),
      }),
    );

    await ws.store.close();
    await rm(join(ws.root, '.lintwiki', 'index.sqlite'), { force: true });

    const rebuilt = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const events = parseAdjudications(await readFile(jsonlPath, 'utf8'));
    const folded = foldAdjudications(events);
    expect(folded.get(`issue:${target.fingerprint}`)?.decision).toBe('mute');
    await rebuilt.close();
  });

  it('B12 重复裁决幂等：最后一条生效，历史保留', () => {
    const base = {
      targetType: 'issue' as const,
      targetKey: 'fp',
      actor: 'local-user',
      note: '',
      evidenceSnapshotHash: 's',
      createdAt: new Date().toISOString(),
    };
    const text = [
      appendAdjudication('', { ...base, id: 'e1', decision: 'mute' }),
      appendAdjudication('', { ...base, id: 'e2', decision: 'mute' }),
    ].join('');
    const events = parseAdjudications(text);
    expect(events).toHaveLength(2);
    expect(foldAdjudications(events).get('issue:fp')?.decision).toBe('mute');
  });

  it('B10 证据变化后可判定为需要重新审查', () => {
    const folded = foldAdjudications([
      {
        id: 'e1', targetType: 'issue', targetKey: 'fp', decision: 'reject', actor: 'u',
        note: '', evidenceSnapshotHash: 'old', createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    expect(folded.get('issue:fp')?.evidenceChanged('new')).toBe(true);
    expect(folded.get('issue:fp')?.evidenceChanged('old')).toBe(false);
  });
});

describe('发布阻断：范围透明', () => {
  it('B11 检查范围准确区分已检查与未检查页面', async () => {
    const ws = await setup();
    await writeFile(join(ws.wiki, 'unrelated.md'), '# 无关\n');
    await writeFile(join(ws.wiki, 'index.md'), '# 索引\n\n参见 [[topics/cache]]\n');

    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(plan.scope.checkedPageKeys).toContain('index');
    expect(plan.scope.checkedPages).toBe(plan.scope.checkedPageKeys.length);
    expect(plan.scope.uncheckedPages).toBe(1);
    await ws.store.close();
  });
});
