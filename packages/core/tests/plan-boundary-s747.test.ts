import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))); });

describe('S7.47 应用前安全边界', () => {
  it('计划 pagePath 被篡改时拒绝且零写入', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s747-'));
    roots.push(root);
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n- fact\n', 'utf8');
    await writeFile(join(root, 'outside.md'), 'keep', 'utf8');
    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      const persisted = await store.getPlan(plan.id);
      const data = JSON.parse(persisted!.json) as { pages: Array<{ pagePath: string }> };
      data.pages[0]!.pagePath = '../outside.md';
      await store.savePlan({ ...persisted!, json: JSON.stringify(data) });
      await expect(applyPlan({ config, store, planId: plan.id, baseDir: root })).rejects.toMatchObject({ code: 'PLAN_STALE' });
      expect(await readFile(join(root, 'outside.md'), 'utf8')).toBe('keep');
    } finally { await store.close(); }
  });

  it('裁决历史不可读时预览失败，不静默丢弃接受记录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s747-'));
    roots.push(root);
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, '.lintwiki', 'adjudications.jsonl'), { recursive: true });
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await expect(buildPlan({ config, store, baseDir: root })).rejects.toMatchObject({ code: 'DB_ERROR' });
    } finally { await store.close(); }
  });

  it('不支持的合法区块是 CONFIG_INVALID，不是裸 Error', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s747-'));
    roots.push(root);
    const config = parseConfig({ sources: 'sources', wiki: 'wiki', blockKeys: ['notes'] });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await expect(buildPlan({ config, store, baseDir: root })).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    } finally { await store.close(); }
  });
});
