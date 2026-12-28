import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildLinkGraph, resolvePageLink } from '../src/graph';
import { startServer } from '../src/index';

describe('链接图谱 buildLinkGraph', () => {
  it('解析 wiki 短链与相对链接，忽略外链和自环，统计正反链数', () => {
    const graph = buildLinkGraph([
      { pageKey: '缓存', path: '缓存.md', content: '见 [[发布]] 和 [外部](https://example.com) 以及 [自己](缓存.md)' },
      { pageKey: '发布', path: '发布.md', content: '引用 [[缓存]]' },
      { pageKey: 'docs/灰度', path: 'docs/灰度.md', content: '回上级 [[缓存]]' },
    ]);
    expect(graph.edges).toEqual([
      { from: 'docs/灰度', to: '缓存' },
      { from: '发布', to: '缓存' },
      { from: '缓存', to: '发布' },
    ]);
    const cache = graph.nodes.find((n) => n.pageKey === '缓存');
    expect(cache?.inDegree).toBe(2);
    expect(cache?.outDegree).toBe(1);
    expect(resolvePageLink('不存在', 'a', new Set(['a']), 'wiki')).toBeUndefined();
  });
});

describe('GET /api/graph', () => {
  it('返回工作区 Wiki 页面间的链接关系', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw-graph-'));
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await mkdir(join(root, 'sources'), { recursive: true });
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({
        sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' },
      }));
      await writeFile(join(root, 'wiki', 'A.md'), '指向 [[B]]\n');
      await writeFile(join(root, 'wiki', 'B.md'), '没有链接\n');
      const server = await startServer({ port: 0, token: 'token', workspace: root });
      try {
        const res = await fetch(`${server.url}/api/graph`, { headers: { authorization: 'Bearer token' } });
        expect(res.status).toBe(200);
        const body = await res.json() as { edges: Array<{ from: string; to: string }> };
        expect(body.edges).toContainEqual({ from: 'A', to: 'B' });
      } finally {
        await server.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }, 20000);
});
