import { describe, expect, it, afterEach } from 'vitest';
import { SqliteStore } from '@lintwiki/storage';
import type { NewLintIssue } from '@lintwiki/core/ports/store';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startServer } from '../src/index';

/**
 * S7.171：补齐四条只有实现、没有测试的路由。
 * 这些路由出错不会让别的测试变红，只会让界面安静地显示错误的空状态。
 */

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)));
});

interface RootOptions {
  withConfig?: boolean;
  config?: Record<string, unknown>;
  sources?: Record<string, string>;
  wiki?: Record<string, string>;
}

async function makeRoot(options: RootOptions = {}): Promise<string> {
  const { withConfig = true, config = {}, sources = {}, wiki = {} } = options;
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-routes-'));
  dirs.push(path);
  await mkdir(join(path, '.lintwiki'), { recursive: true });
  await mkdir(join(path, 'sources'), { recursive: true });
  await mkdir(join(path, 'wiki'), { recursive: true });
  if (withConfig) {
    await writeFile(
      join(path, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', ...config }),
    );
  }
  for (const [name, content] of Object.entries(sources)) {
    const target = join(path, 'sources', name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  for (const [name, content] of Object.entries(wiki)) {
    const target = join(path, 'wiki', name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return path;
}

async function request(
  server: Awaited<ReturnType<typeof startServer>>,
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${server.url}${path}`, {
    method,
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** 直接写索引注入问题：API 没有创建问题的入口，只能从存储层造。 */
async function seedIssue(root: string, pageKey: string, fingerprint: string): Promise<string> {
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  try {
    const issue: NewLintIssue = {
      ruleId: 'EMPTY_PAGE',
      severity: 'info',
      fingerprint,
      pageKey,
      blockKey: null,
      sourcePath: null,
      line: 1,
      message: '这个页面除了标题和自动生成区域之外没有内容。',
      hint: '可以补充人工说明。',
      evidence: '',
    };
    await store.syncIssues(pageKey, [issue], '2026-01-01T00:00:00.000Z');
    const [saved] = await store.listIssues();
    if (!saved) throw new Error('注入问题失败');
    return saved.id;
  } finally {
    await store.close();
  }
}

const pageWithAutoBlock = (pageKey: string): string =>
  [
    '---',
    `wiki_page: ${pageKey}`,
    '---',
    '',
    `# ${pageKey}`,
    '',
    '<!-- wiki:auto:start key="entries" -->',
    '- 一条结论',
    '<!-- wiki:auto:end key="entries" -->',
    '',
  ].join('\n');

describe('GET /api/workspace', () => {
  it('返回工作区根目录与生效的映射配置', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, '/api/workspace');
      expect(status).toBe(200);
      expect(body.root).toBe(root);
      expect(body.needsInit).toBe(false);
      expect(body.config).toEqual({
        sources: 'sources',
        wiki: 'wiki',
        pageMapping: expect.objectContaining({ strategy: expect.any(String) }) as unknown,
      });
    } finally {
      await server.close();
    }
  });

  it('只回显目录映射，不回显 provider 段', async () => {
    const root = await makeRoot({
      config: { providers: { default: 'openai', model: 'gpt-4o-mini' } },
    });
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { body } = await request(server, '/api/workspace');
      expect(Object.keys(body.config as Record<string, unknown>).sort()).toEqual([
        'pageMapping',
        'sources',
        'wiki',
      ]);
      expect(JSON.stringify(body)).not.toContain('providers');
      expect(JSON.stringify(body)).not.toContain('gpt-4o-mini');
    } finally {
      await server.close();
    }
  });

  it('未初始化时标记 needsInit，而不是报错', async () => {
    const root = await makeRoot({ withConfig: false });
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, '/api/workspace');
      expect(status).toBe(200);
      expect(body.needsInit).toBe(true);
    } finally {
      await server.close();
    }
  });
});

describe('GET /api/issues/:id', () => {
  it('问题不存在时返回 NOT_FOUND 并回显标识', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, '/api/issues/missing-id');
      expect(status).toBe(404);
      expect(body.code).toBe('NOT_FOUND');
      expect(body.details).toEqual({ issueId: 'missing-id' });
    } finally {
      await server.close();
    }
  });

  it('问题存在时连同所在页面的区块一起返回', async () => {
    const root = await makeRoot({ wiki: { 'a.md': pageWithAutoBlock('a') } });
    const id = await seedIssue(root, 'a', 'fp-page-present');
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, `/api/issues/${id}`);
      expect(status).toBe(200);
      expect((body.issue as Record<string, unknown>).ruleId).toBe('EMPTY_PAGE');
      const page = body.page as { pageKey: string; blocks: unknown[] } | null;
      expect(page?.pageKey).toBe('a');
      expect(Array.isArray(page?.blocks)).toBe(true);
      expect(page?.blocks.length).toBeGreaterThan(0);
    } finally {
      await server.close();
    }
  });

  it('页面文件已删除时 page 为 null，问题本身仍可读', async () => {
    const root = await makeRoot();
    const id = await seedIssue(root, 'ghost', 'fp-page-missing');
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, `/api/issues/${id}`);
      expect(status).toBe(200);
      expect((body.issue as Record<string, unknown>).pageKey).toBe('ghost');
      expect(body.page).toBeNull();
    } finally {
      await server.close();
    }
  });
});

describe('POST /api/scan', () => {
  it('空来源目录返回 scanned 0', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, '/api/scan', 'POST', {});
      expect(status).toBe(200);
      expect(body.scanned).toBe(0);
      expect(body.ok).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('统计来源数量并建立索引，重复扫描保持幂等', async () => {
    const root = await makeRoot({
      sources: {
        'a.md': '# A\n\n- 甲\n',
        'b.md': '# B\n\n- 乙\n',
      },
    });
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const first = await request(server, '/api/scan', 'POST', {});
      expect(first.status).toBe(200);
      expect(first.body.scanned).toBe(2);

      const second = await request(server, '/api/scan', 'POST', {});
      expect(second.body.scanned).toBe(2);
    } finally {
      await server.close();
    }
  });

  it('忽略被 exclude 的目录', async () => {
    const root = await makeRoot({
      config: { ignore: ['drafts/**'] },
      sources: { 'a.md': '# A\n', 'drafts/draft.md': '# D\n' },
    });
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { body } = await request(server, '/api/scan', 'POST', {});
      expect(body.scanned).toBe(1);
    } finally {
      await server.close();
    }
  });
});

describe('GET /api/runs', () => {
  it('没有运行记录时返回空数组', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, '/api/runs');
      expect(status).toBe(200);
      expect(body.runs).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it('返回已记录运行的摘要', async () => {
    const root = await makeRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await store.startRun({
        id: 'run-1',
        mode: 'apply',
        status: 'running',
        startedAt: '2026-01-01T00:00:00.000Z',
        finishedAt: null,
        summary: {},
      } as never);
    } finally {
      await store.close();
    }

    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const { status, body } = await request(server, '/api/runs');
      expect(status).toBe(200);
      const runs = body.runs as Array<Record<string, unknown>>;
      expect(runs).toHaveLength(1);
      expect(runs[0]?.id).toBe('run-1');
      expect(runs[0]?.status).toBe('running');
    } finally {
      await server.close();
    }
  });
});
