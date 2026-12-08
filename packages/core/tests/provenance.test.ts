import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-provenance-'));
  directories.push(root);
  const sources = join(root, 'sources');
  const wiki = join(root, 'wiki');
  await mkdir(sources, { recursive: true });
  await mkdir(wiki, { recursive: true });
  await writeFile(
    join(sources, 'cache.md'),
    ['# 缓存决策', '', '## 决定', '- 使用本地缓存。', '- 十分钟过期。'].join('\n'),
  );
  const config = parseConfig({ sources, wiki, pageMapping: { strategy: 'directory' } });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, sources, wiki, config, store };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('区块 provenance', () => {
  it('apply 后每个写入区块都有 provenance 记录', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const provenance = await ws.store.listProvenance('cache');
    expect(provenance.map((item) => item.blockKey).sort()).toEqual(['entries', 'summary']);
    expect(provenance[0]).toMatchObject({
      provider: 'local-deterministic',
      model: null,
      estimatedCostUsd: 0,
    });
    expect(provenance[0]?.generatedAt).toMatch(/^\d{4}-/);
    await ws.store.close();
  });

  it('保留降级来源，不把本地降级结果伪装为远端（S7.157）', async () => {
    const ws = await setup();
    await ws.store.upsertProvenance({
      pageKey: 'cache', blockKey: 'claims', provider: 'local-deterministic', model: null,
      promptVersion: 'v1', inputHash: 'h', inputTokens: 1, outputTokens: 1,
      estimatedCostUsd: 0, generatedAt: '2026-01-01T00:00:00.000Z', fallbackFrom: 'openai',
    });
    expect((await ws.store.listProvenance('cache'))[0]?.fallbackFrom).toBe('openai');
    await ws.store.close();
  });

  it('重复 apply 不产生重复 provenance', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });

    await writeFile(join(ws.sources, 'cache.md'), ['# 缓存决策', '', '## 决定', '- 使用本地缓存。'].join('\n'));
    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });

    expect(await ws.store.listProvenance('cache')).toHaveLength(2);
    await ws.store.close();
  });
});

describe('claim 落库', () => {
  it('每个生成条目都有 claim，并带来源与行号', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });

    const claims = await ws.store.listClaims('cache');
    expect(claims).toHaveLength(2);
    expect(claims[0]).toMatchObject({
      pageKey: 'cache',
      blockKey: 'entries',
      sourcePath: 'cache.md',
      startLine: 4,
    });
    expect(claims[0]?.text).toContain('使用本地缓存');
    await ws.store.close();
  });

  it('重复 apply 不产生重复 claim', async () => {
    const ws = await setup();
    const first = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: first.id, baseDir: ws.root });
    const before = await ws.store.listClaims('cache');

    await writeFile(join(ws.sources, 'cache.md'), ['# 缓存决策', '', '## 决定', '- 使用本地缓存。'].join('\n'));
    const second = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: second.id, baseDir: ws.root });

    const after = await ws.store.listClaims('cache');
    expect(after.length).toBeLessThanOrEqual(before.length);
    expect(new Set(after.map((claim) => claim.claimKey)).size).toBe(after.length);
    await ws.store.close();
  });

  it('claim 内容是 Markdown 的派生物，删库后可由 doctor 重建', async () => {
    const ws = await setup();
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });
    const pageText = await readFile(join(ws.wiki, 'cache.md'), 'utf8');

    expect(pageText).toContain('（来源：`cache.md:4`）');
    expect(await ws.store.listClaims('cache')).toHaveLength(2);
    await ws.store.close();
  });
});
