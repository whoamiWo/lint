import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => undefined),
    ),
  );
}, 30_000);

async function setup(count: number, batch?: Record<string, number>) {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-batch-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  const raw = { sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' }, ...(batch ? { batch } : {}) };
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify(raw));
  for (let index = 1; index <= count; index += 1) {
    await writeFile(join(root, 'sources', `p${index}.md`), `# 页面 ${index}\n\n## 要点\n- 要点 ${index}。\n`);
  }
  const config = parseConfig(raw);
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('单批页面数上限真正生效', () => {
  it('配置的 maxPagesPerBatch 限制本次处理的页面数，并说明剩余', async () => {
    // 回归：maxPagesPerBatch 只存在于 config schema 与测试 fixture，
    // 产品代码零引用 —— 用户改它没有任何效果。
    const { root, config, store } = await setup(5, { maxPagesPerBatch: 2 });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      expect(plan.pages).toHaveLength(2);
      const warning = plan.warnings.find((item) => item.includes('还有'));
      expect(warning).toBeDefined();
      expect(warning).toContain('3');
      expect(warning).toContain('maxPagesPerBatch');
    } finally {
      await store.close();
    }
  });

  it('再次预览会继续处理剩余页面', async () => {
    const { root, config, store } = await setup(4, { maxPagesPerBatch: 2 });
    try {
      const first = await buildPlan({ config, store, baseDir: root });
      expect(first.pages.map((page) => page.pageKey).sort()).toEqual(['p1', 'p2']);

      // 模拟第一批已应用。
      const { applyPlan } = await import('../src/apply/apply-plan');
      await applyPlan({ config, store, planId: first.id, baseDir: root });

      const second = await buildPlan({ config, store, baseDir: root });
      expect(second.pages.map((page) => page.pageKey).sort()).toEqual(['p3', 'p4']);
    } finally {
      await store.close();
    }
  });

  it('默认上限足够大，普通导入不会被分批打断', () => {
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    expect(config.batch.maxPagesPerBatch).toBeGreaterThanOrEqual(200);
  });
});
