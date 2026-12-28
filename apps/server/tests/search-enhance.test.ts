import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { buildFallbackOrQuery, buildPrefixMatchQuery } from '../src/search-enhance';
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
  const root = await mkdtemp(join(tmpdir(), 'lw-search-enh-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'redis-guide.md'), '# Redis 入门\n\n## 要点\n- Redis 是内存键值数据库。\n');
  await writeFile(join(root, 'sources', 'ops.md'), '# 运维手册\n\n## 要点\n- 磁盘清理脚本每周运行。\n');
  const workspace = await openWorkspace(root);
  opened.push(workspace);
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  const plan = await buildPlan({ config, store: workspace.store, baseDir: root });
  await applyPlan({ config, store: workspace.store, planId: plan.id, baseDir: root });
  return workspace;
}

describe('搜索增强', () => {
  it('英文前缀查询构造带 *，中文不泛化', () => {
    expect(buildPrefixMatchQuery('red')).toContain('*');
    expect(buildPrefixMatchQuery('缓存')).toBe('"缓 存"');
  });

  it('多词 AND 无结果时构造 OR 降级查询', () => {
    expect(buildFallbackOrQuery('Redis 不存在词')).toContain(' OR ');
    expect(buildFallbackOrQuery('单词')).toBeNull();
  });

  it('搜索接口支持英文前缀命中、标题命中标记与多词 OR 降级', async () => {
    const workspace = await seeded();
    const prefix = await handleApi(workspace, { method: 'GET', path: '/api/search?q=redi', body: undefined });
    const prefixHits = (prefix.body as { hits: Array<{ pageKey: string; titleMatch: boolean }> }).hits;
    expect(prefixHits.length).toBeGreaterThan(0);
    expect(prefixHits[0]?.titleMatch).toBe(true);

    const fallback = await handleApi(workspace, { method: 'GET', path: '/api/search?q=Redis%20完全无关词', body: undefined });
    const fallbackHits = (fallback.body as { hits: Array<{ pageKey: string }> }).hits;
    expect(fallbackHits.map((h) => h.pageKey)).toContain('redis-guide');
  });
});
