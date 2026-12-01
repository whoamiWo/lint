import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-runs-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }));
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('运行历史', () => {
  it('应用变更后留下一条 apply 运行记录', async () => {
    // 回归：只有 scan 写 runs 表，applyPlan 完全不记。
    // /api/runs 与 /api/status 的 recentRuns 几乎永远是空的，
    // 用户无法知道「上次应用是什么时候、成功了没有」。
    const { root, config, store } = await setup();
    try {
      await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条。\n');
      const plan = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: plan.id, baseDir: root });

      const runs = await store.listRuns(10);
      const applyRun = runs.find((run) => run.mode === 'apply');
      expect(applyRun).toBeDefined();
      expect(applyRun?.status).toBe('success');
      expect(applyRun?.finishedAt).toBeTruthy();
      expect(applyRun?.summary).toMatchObject({ writtenFiles: 1 });
    } finally {
      await store.close();
    }
  });

  it('应用失败也留下记录并标记失败', async () => {
    const { root, config, store } = await setup();
    try {
      // 不存在的 planId：applyPlan 直接抛错。
      await expect(applyPlan({ config, store, planId: 'no-such-plan', baseDir: root })).rejects.toThrow();
      const runs = await store.listRuns(10);
      const failed = runs.find((run) => run.mode === 'apply');
      expect(failed?.status).toBe('failed');
    } finally {
      await store.close();
    }
  });
});
