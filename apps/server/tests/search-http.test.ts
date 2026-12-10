import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';

const TOKEN = 'search-test-token';
const directories: string[] = [];
const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-search-http-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  await writeFile(join(root, 'sources', 'cache.md'), '# 缓存策略\n\n## 要点\n- 使用 Redis 缓存。\n');
  return root;
}

describe('search real HTTP query', () => {
  it('真实服务保留 q 参数并返回命中', async () => {
    const root = await workspace();
    const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
    open.push(instance.close);

    // 先走真实 preview + apply，搜索只索引已编译页面。
    const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
    const preview = await fetch(`${instance.url}/api/preview`, { method: 'POST', headers: auth, body: '{}' });
    const plan = (await preview.json()) as { planId: string };
    await fetch(`${instance.url}/api/plans/${plan.planId}/apply`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ confirm: true }),
    });

    const response = await fetch(`${instance.url}/api/search?q=${encodeURIComponent('缓存')}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { query: string; hits: Array<{ pageKey: string }> };
    expect(body.query).toBe('缓存');
    expect(body.hits.map((hit) => hit.pageKey)).toContain('cache');
  });
});
