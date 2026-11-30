import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { handleApi } from '../src/routes';
import { openWorkspace } from '../src/workspace';

const directories: string[] = [];
const opened: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((workspace) => workspace.close()));
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function seeded() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-search-api-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'cache.md'), '# 缓存策略\n\n## 要点\n- 使用 Redis 缓存十分钟过期。\n');
  await writeFile(join(root, 'sources', 'queue.md'), '# 队列设计\n\n## 要点\n- 消息队列保证顺序。\n');
  const workspace = await openWorkspace(root);
  opened.push(workspace);
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  const plan = await buildPlan({ config, store: workspace.store, baseDir: root });
  await applyPlan({ config, store: workspace.store, planId: plan.id, baseDir: root });
  return workspace;
}

describe('search API', () => {
  it('中文与英文查询返回页面和摘要', async () => {
    const workspace = await seeded();
    const zh = await handleApi(workspace, { method: 'GET', path: '/api/search?q=%E7%BC%93%E5%AD%98', body: undefined });
    expect(zh.status).toBe(200);
    const zhBody = zh.body as { query: string; hits: Array<{ pageKey: string; snippet: string }> };
    expect(zhBody.query).toBe('缓存');
    expect(zhBody.hits.map((hit) => hit.pageKey)).toContain('cache');
    expect(zhBody.hits[0]?.snippet).toContain('缓存');

    const en = await handleApi(workspace, { method: 'GET', path: '/api/search?q=redis', body: undefined });
    expect((en.body as { hits: Array<{ pageKey: string }> }).hits.map((hit) => hit.pageKey)).toContain('cache');
  });

  it('空查询和无结果都返回 200 空数组', async () => {
    const workspace = await seeded();
    const empty = await handleApi(workspace, { method: 'GET', path: '/api/search?q=', body: undefined });
    expect(empty.status).toBe(200);
    expect((empty.body as { hits: unknown[] }).hits).toEqual([]);
    const none = await handleApi(workspace, { method: 'GET', path: '/api/search?q=%E4%B8%8D%E5%AD%98%E5%9C%A8', body: undefined });
    expect((none.body as { hits: unknown[] }).hits).toEqual([]);
  });

  it('特殊查询字符不会破坏接口', async () => {
    const workspace = await seeded();
    const result = await handleApi(workspace, { method: 'GET', path: '/api/search?q=%22%2A%29', body: undefined });
    expect(result.status).toBe(200);
    expect((result.body as { hits: unknown[] }).hits).toEqual([]);
  });
});
