import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleApi } from '../src/routes';
import { openWorkspace } from '../src/workspace';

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

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-claims-api-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条要点\n');
  const workspace = await openWorkspace(root);
  workspaces.push(workspace);
  return workspace;
}

describe('claims API', () => {
  it('损坏裁决行显式报错，不静默忽略人工决定', async () => {
    const ws = await workspace();
    await writeFile(join(ws.root, '.lintwiki', 'adjudications.jsonl'), '{broken\n');
    await expect(handleApi(ws, { method: 'GET', path: '/api/claims', body: undefined })).rejects.toMatchObject({
      code: 'DB_ERROR', details: { lines: [1] },
    });
  });

  it('GET /api/claims 返回候选列表', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, { method: 'GET', path: '/api/claims', body: undefined });
    expect(result.status).toBe(200);
    expect(Array.isArray(result.body)).toBe(true);
  });

  it('claimKey 必须是字符串', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, {
      method: 'POST', path: '/api/claims/adjudicate', body: { claimKey: { nested: true }, decision: 'accept' },
    });
    expect(result).toMatchObject({ status: 400, body: { code: 'CONFIG_INVALID', details: { field: 'claimKey' } } });
  });

  it('裁决 issueId 必须是非空字符串', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, {
      method: 'POST', path: '/api/issues//adjudicate', body: { decision: 'mute' },
    });
    expect(result).toMatchObject({ status: 400, body: { code: 'CONFIG_INVALID', details: { field: 'issueId' } } });
  });

  it('空白 claimKey 在查询前返回 400', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, {
      method: 'POST', path: '/api/claims/adjudicate', body: { claimKey: '   ', decision: 'accept' },
    });
    expect(result).toMatchObject({ status: 400, body: { code: 'CONFIG_INVALID', details: { field: 'claimKey' } } });
  });

  it('未知 claimKey 返回 404', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, {
      method: 'POST',
      path: '/api/claims/adjudicate',
      body: { claimKey: 'nope', decision: 'accept' },
    });
    expect(result.status).toBe(404);
  });

  it('非法 note 在裁决写入前返回 400', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, {
      method: 'POST',
      path: '/api/claims/adjudicate',
      body: { claimKey: 'x', decision: 'accept', note: { bad: true } },
    });
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ code: 'CONFIG_INVALID', details: { field: 'note' } });
  });

  it('非法 decision 返回 400', async () => {
    const ws = await workspace();
    const result = await handleApi(ws, {
      method: 'POST',
      path: '/api/claims/adjudicate',
      body: { claimKey: 'x', decision: 'maybe' },
    });
    expect(result.status).toBe(400);
  });
});
