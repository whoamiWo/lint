import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';
import { exportStaticSite } from '../src/export-static';
import { resolveOpenTarget } from '../src/open';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) =>
    rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
  ));
});

async function makeWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-export-'));
  dirs.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki', 'topic'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'wiki', '首页.md'), '# 首页\n\n链接到 [[topic/子页]]\n');
  await writeFile(join(root, 'wiki', 'topic', '子页.md'), '# 子页\n\n内容\n');
  return root;
}

describe('POST /api/export/static 导出静态站点', () => {
  it('在工作区 export/ 下生成可离线打开的 HTML，并支持打开导出目录白名单', async () => {
    const root = await makeWorkspace();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const response = await fetch(`${server.url}/api/export/static`, {
        method: 'POST',
        headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
        body: '{}',
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { ok: boolean; pageCount: number; dir: string; files: string[] };
      expect(body.ok).toBe(true);
      expect(body.pageCount).toBe(2);
      expect(body.dir).toBe(join(root, 'export'));
      expect(body.files).toContain('index.html');
      const index = await readFile(join(root, 'export', 'index.html'), 'utf8');
      expect(index).toContain('首页.html');
      const home = await readFile(join(root, 'export', '首页.html'), 'utf8');
      expect(home).toContain('href="topic-子页.html"');

      const workspaceLike = { root, wikiDir: join(root, 'wiki'), sourcesDir: join(root, 'sources') } as Parameters<typeof resolveOpenTarget>[0];
      const resolved = resolveOpenTarget(workspaceLike, 'export');
      expect(resolved.ok).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('再次导出时清理已删除页面对应的旧 HTML，但保留用户放进 export 的其他文件', async () => {
    const root = await makeWorkspace();
    const workspace = { root, wikiDir: join(root, 'wiki') };
    await exportStaticSite(workspace);
    await writeFile(join(root, 'export', '我的笔记.txt'), '用户文件');
    await rm(join(root, 'wiki', 'topic', '子页.md'));
    const second = await exportStaticSite(workspace);
    expect(second.files).not.toContain('topic-子页.html');
    const names = await import('node:fs/promises').then((fs) => fs.readdir(join(root, 'export')));
    expect(names).not.toContain('topic-子页.html');
    expect(names).toContain('我的笔记.txt');
  });

  it('wiki 目录外符号链接不被读取进导出；未初始化工作区拒绝导出', async () => {
    const root = await makeWorkspace();
    const outsideDir = await mkdtemp(join(tmpdir(), 'lintwiki-outside-'));
    dirs.push(outsideDir);
    await writeFile(join(outsideDir, 'secret.md'), 'SECRET-OUTSIDE');
    await symlink(join(outsideDir, 'secret.md'), join(root, 'wiki', 'link.md'), 'file').catch(() => undefined);

    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const res = await fetch(`${server.url}/api/export/static`, {
        method: 'POST',
        headers: { authorization: 'Bearer token' },
        body: '{}',
      });
      expect(res.status).toBe(200);
      const index = await readFile(join(root, 'export', 'index.html'), 'utf8');
      expect(index).not.toContain('link');
    } finally {
      await server.close();
    }

    const emptyRoot = await mkdtemp(join(tmpdir(), 'lintwiki-export-uninit-'));
    dirs.push(emptyRoot);
    const uninit = await startServer({ port: 0, token: 'token', workspace: emptyRoot });
    try {
      const res = await fetch(`${uninit.url}/api/export/static`, {
        method: 'POST',
        headers: { authorization: 'Bearer token' },
        body: '{}',
      });
      expect(res.status).not.toBe(200);
    } finally {
      await uninit.close();
    }
  });
});

describe('导出静态站点的目录清理（S7.190）', () => {
  it('不删除 export/ 下符号链接或目录形式的 .html 条目', async () => {
    const root = await makeWorkspace();
    const { exportStaticSite: runExport } = await import('../src/export-static');
    await runExport({ root, wikiDir: join(root, 'wiki') });
    const dirEntry = join(root, 'export', 'keep.html');
    await mkdir(dirEntry, { recursive: true });
    await writeFile(join(dirEntry, 'inner.txt'), 'keep');
    await runExport({ root, wikiDir: join(root, 'wiki') });
    expect(await readFile(join(dirEntry, 'inner.txt'), 'utf8')).toBe('keep');
  });
});
