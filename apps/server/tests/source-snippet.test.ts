import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleApi } from '../src/routes';
import { openWorkspace } from '../src/workspace';
import { readSourceSnippet } from '../src/open';

const directories: string[] = [];
const workspaces: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

const LINES = ['# 标题', '', '第一行', '第二行', '第三行', '第四行', '第五行', '第六行', '第七行'];

async function workspace(content = `${LINES.join('\n')}\n`) {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-source-snippet-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'a.md'), content);
  const ws = await openWorkspace(root);
  workspaces.push(ws);
  return ws;
}

describe('readSourceSnippet', () => {
  it('返回目标行前后片段并只高亮目标行', async () => {
    const ws = await workspace();
    const result = readSourceSnippet(ws, 'a.md', 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snippet).toMatchObject({ path: 'a.md', line: 5, startLine: 2, endLine: 8, totalLines: 9 });
    expect(result.snippet.lines.map((line) => line.number)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(result.snippet.lines.filter((line) => line.current)).toEqual([{ number: 5, text: '第三行', current: true }]);
  });

  it('行号越界时夹到末行，缺省行号从第 1 行开始', async () => {
    const ws = await workspace();
    const clamped = readSourceSnippet(ws, 'a.md', 999);
    expect(clamped.ok).toBe(true);
    if (clamped.ok) {
      expect(clamped.snippet.line).toBe(9);
      expect(clamped.snippet.startLine).toBe(6);
      expect(clamped.snippet.endLine).toBe(9);
    }
    const first = readSourceSnippet(ws, 'a.md', undefined);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.snippet.line).toBe(1);
      expect(first.snippet.startLine).toBe(1);
      expect(first.snippet.lines[0]).toMatchObject({ number: 1, text: '# 标题', current: true });
    }
  });

  it('CRLF 行尾被统一处理，尾随换行不产生额外空行', async () => {
    const ws = await workspace(LINES.join('\r\n') + '\r\n');
    const result = readSourceSnippet(ws, 'a.md', 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snippet.totalLines).toBe(9);
    expect(result.snippet.lines.find((line) => line.current)?.text).toBe('第三行');
  });

  it('拒绝路径穿越、绝对路径、反斜杠与控制字符', async () => {
    const ws = await workspace();
    for (const bad of ['../outside.md', '/etc/passwd', 'sources\\a.md', 'C:/a.md', 'a\u0000b.md', '']) {
      const result = readSourceSnippet(ws, bad, 1);
      expect(result.ok).toBe(false);
    }
  });

  it('不存在的文件与目录路径都返回失败', async () => {
    const ws = await workspace();
    expect(readSourceSnippet(ws, 'missing.md', 1).ok).toBe(false);
    await mkdir(join(ws.root, 'sources', 'folder'), { recursive: true });
    expect(readSourceSnippet(ws, 'folder', 1).ok).toBe(false);
  });
});

describe('GET /api/source-snippet', () => {
  it('返回来源片段', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, { method: 'GET', path: '/api/source-snippet?path=a.md&line=5', body: undefined });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ path: 'a.md', line: 5, startLine: 2, endLine: 8, totalLines: 9 });
  });

  it('非法路径与非法行号返回受控错误而不是崩溃', async () => {
    const ws = await workspace();
    const traversal = await handleApi(ws, { method: 'GET', path: `/api/source-snippet?path=${encodeURIComponent('../x.md')}`, body: undefined });
    expect(traversal).toMatchObject({ status: 400, body: { code: 'CONFIG_INVALID' } });
    const missing = await handleApi(ws, { method: 'GET', path: '/api/source-snippet?path=missing.md&line=3', body: undefined });
    expect(missing).toMatchObject({ status: 400, body: { code: 'CONFIG_INVALID' } });
    const badLine = await handleApi(ws, { method: 'GET', path: '/api/source-snippet?path=a.md&line=abc', body: undefined });
    expect(badLine.status).toBe(200);
    expect(badLine.body).toMatchObject({ line: 1 });
  });
});
