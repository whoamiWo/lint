import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';
import { readJournal } from '@lintwiki/core/recovery/journal';
import type { StorePort } from '@lintwiki/core/ports/store';

const directories: string[] = [];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-partial-'));
  directories.push(root);
  const sources = join(root, 'sources');
  const wiki = join(root, 'wiki');
  await mkdir(sources, { recursive: true });
  await mkdir(wiki, { recursive: true });
  await writeFile(join(sources, 'a.md'), '# A\n\n## 要点\n- 一条要点\n');
  const config = parseConfig({ sources, wiki, pageMapping: { strategy: 'directory' } });
  return { root, sources, wiki, config };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

function failingStore(base: SqliteStore, mode: 'index' | 'lint'): StorePort {
  return new Proxy(base as unknown as StorePort, {
    get(target, property) {
      if (mode === 'index' && property === 'upsertPage') {
        return async () => { throw new Error('模拟索引失败'); };
      }
      if (mode === 'lint' && property === 'reconcilePageIssues') return undefined;
      if (mode === 'lint' && property === 'syncIssues') {
        return async () => { throw new Error('模拟 Lint 失败'); };
      }
      // 私有字段需要真实 target 作为 this，不能用 proxy receiver。
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

describe('apply partial success', () => {
  it('索引阶段失败返回 requiresDoctor，文件已经写入', async () => {
    const ws = await setup();
    const base = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config: ws.config, store: base, baseDir: ws.root });
    const result = await applyPlan({ config: ws.config, store: failingStore(base, 'index'), planId: plan.id, baseDir: ws.root });

    expect(result.requiresDoctor).toBe(true);
    expect(result.indexUpdated).toBe(false);
    expect(result.lintUpdated).toBe(false);
    expect(result.partialFailure?.stage).toBe('index');
    expect(result.runId).toBeTruthy();
    expect(await readFile(join(ws.wiki, 'a.md'), 'utf8')).toContain('一条要点');
    await base.close();
  });

  it('Lint 阶段失败时索引已完成但仍要求 doctor', async () => {
    const ws = await setup();
    const base = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config: ws.config, store: base, baseDir: ws.root });
    const result = await applyPlan({ config: ws.config, store: failingStore(base, 'lint'), planId: plan.id, baseDir: ws.root });

    expect(result.requiresDoctor).toBe(true);
    expect(result.indexUpdated).toBe(true);
    expect(result.lintUpdated).toBe(false);
    expect(result.partialFailure?.stage).toBe('lint');
    expect(result.runId).toBeTruthy();
    expect(await base.listPages()).toHaveLength(1);
    await base.close();
  });

  it('计划状态收口失败保留可恢复 journal，不伪装为已完成', async () => {
    const ws = await setup();
    const base = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config: ws.config, store: base, baseDir: ws.root });
    const store = new Proxy(base as unknown as StorePort, {
      get(target, property) {
        if (property === 'updatePlanStatus') {
          return async () => { throw new Error('模拟计划收口失败'); };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    const result = await applyPlan({ config: ws.config, store, planId: plan.id, baseDir: ws.root });
    expect(result.requiresDoctor).toBe(true);
    expect(result.partialFailure?.stage).toBe('finalize');
    expect((await base.getPlan(plan.id))?.status).toBe('applying');
    if (!result.runId) throw new Error('missing recovery run');
    expect(await readJournal(ws.root, result.runId)).toMatchObject({ kind: 'ok', journal: { status: 'failed_recoverable' } });
    await base.close();
  });
});
