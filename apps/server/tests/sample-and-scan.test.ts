import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) =>
    rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
  ));
});

async function makeRoot(strategy = 'directory'): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-sample-scan-'));
  dirs.push(path);
  await mkdir(join(path, '.lintwiki'), { recursive: true });
  await mkdir(join(path, 'sources'), { recursive: true });
  await mkdir(join(path, 'wiki'), { recursive: true });
  await writeFile(join(path, '.lintwiki', 'config.json'), JSON.stringify({
    sources: 'sources',
    wiki: 'wiki',
    pageMapping: { strategy },
  }));
  return path;
}

async function request(server: { url: string }, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${server.url}${path}`, {
    method,
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe('一键示例接口 POST /api/sample', () => {
  it('写入示例文件并可在 preview→apply 后生成页面；再次调用不重复覆盖', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const first = await request(server, '/api/sample', 'POST', {});
      expect(first.status).toBe(200);
      const created = first.body.created as string[];
      expect(created.length).toBeGreaterThanOrEqual(3);
      expect(first.body.skipped).toEqual([]);

      const second = await request(server, '/api/sample', 'POST', {});
      expect(second.status).toBe(200);
      expect(second.body.created).toEqual([]);
      expect(second.body.skipped).toEqual(created);

      const preview = await request(server, '/api/preview', 'POST', {});
      const plan = preview.body.plan as { pages: Array<{ pageKey: string }> };
      expect(plan.pages.length).toBe(created.length);

      const applied = await request(server, `/api/plans/${preview.body.planId}/apply`, 'POST', { confirm: true });
      expect(applied.status).toBe(200);

      const pages = await request(server, '/api/pages');
      expect((pages.body.pages as unknown[]).length).toBe(created.length);
    } finally {
      await server.close();
    }
  });

  it('同名已有用户文件原样保留，绝不覆盖', async () => {
    const root = await makeRoot();
    const userText = '# 缓存策略\n\n用户自己的内容\n';
    await writeFile(join(root, 'sources', '缓存策略.md'), userText, 'utf8');
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const result = await request(server, '/api/sample', 'POST', {});
      expect(result.status).toBe(200);
      expect(result.body.skipped).toContain('缓存策略.md');
      expect(await readFile(join(root, 'sources', '缓存策略.md'), 'utf8')).toBe(userText);
    } finally {
      await server.close();
    }
  });

  it('来源目录被同名文件占用时返回 400 可读配置错误而不是 500', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      await rm(join(root, 'sources'), { recursive: true });
      await writeFile(join(root, 'sources'), 'not a dir');
      const result = await request(server, '/api/sample', 'POST', {});
      expect(result.status).toBe(400);
      expect(result.body.code).toBe('CONFIG_INVALID');
    } finally {
      await server.close();
    }
  });
});

describe('POST /api/scan 与检查来源语义', () => {
  it('扫描不写入 Wiki，且不吞掉未编译的来源修改', async () => {
    const root = await makeRoot();
    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n- 第一版\n');
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const beforeScan = await request(server, '/api/preview', 'POST', {});
      const apply = await request(server, `/api/plans/${beforeScan.body.planId}/apply`, 'POST', { confirm: true });
      expect(apply.status).toBe(200);

      await writeFile(join(root, 'sources', 'a.md'), '# A\n\n- 第二版修改\n');
      await writeFile(join(root, 'sources', 'b.md'), '# B\n\n- 新增\n');

      const scan = await request(server, '/api/scan', 'POST', {});
      expect(scan.status).toBe(200);
      expect(scan.body).toMatchObject({ ok: true, scanned: 2, added: 1, modified: 1 });

      // scan 不写 wiki：b 还不应出现在页面索引里
      expect(await readdir(join(root, 'wiki'))).toEqual(['a.md']);

      // 扫描后预览仍能看见这两处变更
      const after = await request(server, '/api/preview', 'POST', {});
      const plan = after.body.plan as { changedSources: Array<{ path: string; kind: string }> };
      expect(plan.changedSources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'a.md', kind: 'modified' }),
          expect.objectContaining({ path: 'b.md', kind: 'added' }),
        ]),
      );
    } finally {
      await server.close();
    }
  });
});
