import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applySlice } from '../src/slice/apply';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => undefined),
    ),
  );
}, 30_000);

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-scan-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }));
  await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条。\n');
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('先扫描再预览', () => {
  it('scan 建立来源索引后，preview 仍会生成从未生成过的页面', async () => {
    // 回归：scan 调 repairIndex 把所有来源写进 sources 表（含 pageKey、contentHash）。
    // 之后 preview 判定 changed = known.contentHash !== file.contentHash 为 false，
    // 于是「扫描 1 个来源，本次涉及 0 个页面」，页面永远生成不出来。
    const { root, config, store } = await setup();
    try {
      await applySlice({ config, store, mode: 'scan', baseDir: root });

      const plan = await buildPlan({ config, store, baseDir: root });
      expect(plan.pages).toHaveLength(1);
      expect(plan.pages[0]?.pageKey).toBe('a');
      expect(plan.pages[0]?.action).toBe('create');
    } finally {
      await store.close();
    }
  });

  it('页面已生成且来源未变时仍然是「无变化」', async () => {
    const { root, config, store } = await setup();
    try {
      const first = await buildPlan({ config, store, baseDir: root });
      const { applyPlan } = await import('../src/apply/apply-plan');
      await applyPlan({ config, store, planId: first.id, baseDir: root });

      const second = await buildPlan({ config, store, baseDir: root });
      expect(second.pages).toHaveLength(0);
    } finally {
      await store.close();
    }
  });

  it('用户手动删掉生成的页面后不擅自重建', async () => {
    // 删页面可能是故意的；只有「从未生成过」才自动补。
    const { root, config, store } = await setup();
    try {
      const first = await buildPlan({ config, store, baseDir: root });
      const { applyPlan } = await import('../src/apply/apply-plan');
      await applyPlan({ config, store, planId: first.id, baseDir: root });
      await rm(join(root, 'wiki', 'a.md'), { force: true });

      const second = await buildPlan({ config, store, baseDir: root });
      expect(second.pages).toHaveLength(0);
    } finally {
      await store.close();
    }
  });
});

describe('重建索引后仍能生成新页面', () => {
  it('repairIndex 建了来源索引但页面还没生成时，预览仍会生成', async () => {
    // 回归：repairIndex 会给「还没有对应 wiki 页面」的来源也写 pageKey。
    // 之后 preview 看到 known.pageKey 有值、contentHash 相同，判成「无变化」，
    // 于是页面永远生成不出来。触发路径：doctor --recover 后再预览、或分批导入。
    const { root, config, store } = await setup();
    try {
      const { repairIndex } = await import('../src/recovery/repair-index');
      await repairIndex({ config, store, baseDir: root });

      const source = await store.getSource('a.md');
      expect(source?.pageKey).toBe('a');

      const plan = await buildPlan({ config, store, baseDir: root });
      expect(plan.pages).toHaveLength(1);
      expect(plan.pages[0]?.action).toBe('create');
    } finally {
      await store.close();
    }
  });
});
