import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';
import { openAtLine, resolveOpenTarget } from '../src/open';
import { openWorkspace } from '../src/workspace';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) =>
    rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
  ));
});

async function makeRoot(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-undo-batch-'));
  dirs.push(path);
  await mkdir(join(path, '.lintwiki'), { recursive: true });
  await mkdir(join(path, 'sources'), { recursive: true });
  await mkdir(join(path, 'wiki'), { recursive: true });
  await writeFile(join(path, '.lintwiki', 'config.json'), JSON.stringify({
    sources: 'sources',
    wiki: 'wiki',
    pageMapping: { strategy: 'directory' },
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

async function wikiFiles(root: string): Promise<string[]> {
  const entries = await readdir(join(root, 'wiki'), { recursive: true });
  return entries.filter((name) => name.endsWith('.md')).sort();
}

async function sampleAndApply(root: string, server: { url: string }) {
  await request(server, '/api/sample', 'POST', {});
  const preview = await request(server, '/api/preview', 'POST', {});
  const applied = await request(server, `/api/plans/${preview.body.planId}/apply`, 'POST', { confirm: true });
  expect(applied.status).toBe(200);
  return wikiFiles(root);
}

describe('撤销上一次应用 GET/POST /api/undo', () => {
  it('应用后未改动时可回退本次新建页面；快照消费后再次撤销报 400', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      expect(await wikiFiles(root)).toEqual([]);
      const beforeUndo = await request(server, '/api/undo');
      expect(beforeUndo.body.available).toBe(false);

      const files = await sampleAndApply(root, server);
      expect(files.length).toBeGreaterThan(0);
      const afterApply = await request(server, '/api/undo');
      expect(afterApply.body.available).toBe(true);

      const undone = await request(server, '/api/undo', 'POST', {});
      expect(undone.status).toBe(200);
      expect(undone.body.undoneFiles).toEqual(files);
      expect(await wikiFiles(root)).toEqual([]);
      // 撤销后索引与磁盘一致：页面列表为空，再预览不应因索引残留报错。
      const pages = await request(server, '/api/pages');
      expect(pages.body.pages).toEqual([]);

      const again = await request(server, '/api/undo', 'POST', {});
      expect(again.status).toBe(400);
      expect(again.body.code).toBe('CONFIG_INVALID');
    } finally {
      await server.close();
    }
  });

  it('更新已有页面后回退恢复原内容；应用后手动编辑过的页面拒绝回退且不半撤销', async () => {
    const root = await makeRoot();
    await writeFile(join(root, 'sources', '我的笔记.md'), '# 我的笔记\n\n第一版内容要点。\n', 'utf8');
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const files = await sampleAndApply(root, server);
      const undone = await request(server, '/api/undo', 'POST', {});
      expect(undone.status).toBe(200);
      expect(await wikiFiles(root)).toEqual([]);
      expect(files.length).toBeGreaterThan(0);

      // 再应用一次，并在应用后手动改其中一个 wiki 文件：undo 必须整体拒绝、保留手改。
      const second = await sampleAndApply(root, server);
      const victim = second[0]!;
      await writeFile(join(root, 'wiki', victim), '# 用户手动改过的内容\n', 'utf8');
      const conflict = await request(server, '/api/undo', 'POST', {});
      expect(conflict.status).toBe(409);
      expect(conflict.body.code).toBe('PLAN_STALE');
      expect(((conflict.body.details ?? {}) as { files?: string[] }).files).toContain(victim);
      expect(await readFile(join(root, 'wiki', victim), 'utf8')).toBe('# 用户手动改过的内容\n');
      // 其余文件也未被部分回退（冲突拒绝在任何写盘之前）。
      for (const name of second) expect((await readFile(join(root, 'wiki', name), 'utf8')).length).toBeGreaterThan(0);
    } finally {
      await server.close();
    }
  });
});

describe('批量裁决 POST /api/issues/batch', () => {
  it('批量 mute 只处理 open 问题并返回计数；非法参数返回 400', async () => {
    const root = await makeRoot();
    // 写入两篇互为重复或带格式问题的笔记，确保至少有一条 open issue；同时验证幂等跳过。
    await writeFile(join(root, 'sources', 'a.md'), '# 标题A\n\n- 没有句号但带 [[不存在页面]] 链接\n', 'utf8');
    await writeFile(join(root, 'sources', 'b.md'), '# 标题B\n\n- 重复断链 [[不存在页面]]\n', 'utf8');
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      await request(server, '/api/scan', 'POST', {});
      const list = await request(server, '/api/issues');
      const issues = list.body.issues as Array<{ id: string; status: string }>;
      if (issues.length === 0) {
        // 空库也必须返回 200 且 processed=0，不报错。
        const empty = await request(server, '/api/issues/batch', 'POST', { issueIds: ['nonexistent'], decision: 'mute' });
        expect(empty.status).toBe(200);
        expect(empty.body.processed).toBe(0);
        expect(empty.body.skipped).toBe(1);
        return;
      }
      const ids = issues.slice(0, 2).map((issue) => issue.id);
      const result = await request(server, '/api/issues/batch', 'POST', { issueIds: ids, decision: 'mute' });
      expect(result.status).toBe(200);
      expect(result.body.processed).toBe(ids.length);

      const again = await request(server, '/api/issues/batch', 'POST', { issueIds: ids, decision: 'mute' });
      expect(again.body.processed).toBe(0);
      expect(again.body.skipped).toBe(ids.length);

      expect((await request(server, '/api/issues/batch', 'POST', { issueIds: [], decision: 'mute' })).status).toBe(400);
      expect((await request(server, '/api/issues/batch', 'POST', { issueIds: ['x'], decision: 'explode' })).status).toBe(400);
    } finally {
      await server.close();
    }
  });
});

describe('打开来源文件与按行定位', () => {
  it('拒绝越界 sourcePath，合法 sourcePath 在 sourcesDir 内', async () => {
    const root = await makeRoot();
    await writeFile(join(root, 'sources', 'note.md'), '# Note\n\n第一行\n第二行\n', 'utf8');
    const workspace = await openWorkspace(root);
    try {
      const bad = resolveOpenTarget(workspace, 'source', undefined, '../../outside.md');
      expect(bad.ok).toBe(false);
      const abs = resolveOpenTarget(workspace, 'source', undefined, join(root, 'sources', 'note.md'));
      expect(abs.ok).toBe(false);
      const good = resolveOpenTarget(workspace, 'source', undefined, 'note.md');
      expect(good.ok).toBe(true);
    } finally {
      await workspace.store.close();
    }
  });

  it('配置 code 编辑器时用 execFile 参数数组传 --goto file:line，编辑器不存在则回退默认打开器', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const result = await openAtLine('/tmp/fake-note.md', 7, {
      editorCommand: 'code',
      exec: async (command, args) => { calls.push({ command, args }); },
    });
    expect(result.mode).toBe('line');
    expect(calls[0]?.command).toBe('code');
    expect(calls[0]?.args).toEqual(['--goto', '/tmp/fake-note.md:7']);

    // 白名单外的命令名（含路径/空格）不能作为 editorCommand 执行
    const fallback = await openAtLine('/tmp/fake-note.md', 3, {
      editorCommand: 'evil && touch pwn',
      exec: async (command, args) => { calls.push({ command, args }); },
    });
    expect(fallback.mode).toBe('file');
    // 只执行了系统默认打开器（参数里只有文件路径本身），恶意 editorCommand 从未进入 argv。
    expect(calls.length).toBe(2);
    expect(calls[1]?.args).toEqual(['/tmp/fake-note.md']);
    expect(calls[1]?.command).not.toContain('evil');
  });

  it('POST /api/open 对非法 sourcePath 返回 400 而不启动外部进程', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const response = await request(server, '/api/open', 'POST', { target: 'source', sourcePath: '../secret.md' });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('CONFIG_INVALID');
    } finally {
      await server.close();
    }
  });
});

describe('撤销快照在 apply 失败时保留（S7.187）', () => {
  it('预建快照被丢弃后，上一次成功应用的快照仍然可撤销', async () => {
    const root = await makeRoot();
    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const files = await sampleAndApply(root, server);
      const before = await request(server, '/api/undo');
      expect(before.body.available).toBe(true);
      const oldSnapshotId = before.body.snapshotId;

      // 直接走 capture + discard（等价于 applyPlan 抛错/零写入时服务端丢弃新快照的路径）
      const { captureUndoSnapshot, discardUndoSnapshot } = await import('../src/undo.js');
      const ws = await openWorkspace(root);
      try {
        const newId = await captureUndoSnapshot(ws, [{ path: files[0] ?? 'x.md', afterText: 'changed' }]);
        expect(newId).not.toBeNull();
        await discardUndoSnapshot(ws, newId);
      } finally {
        await ws.store.close();
      }

      const after = await request(server, '/api/undo');
      expect(after.body.available).toBe(true);
      expect(after.body.snapshotId).toBe(oldSnapshotId);
      const undone = await request(server, '/api/undo', 'POST', {});
      expect(undone.status).toBe(200);
    } finally {
      await server.close();
    }
  });
});
