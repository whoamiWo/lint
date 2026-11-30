import { describe, expect, it, afterEach } from 'vitest';
import { SCHEMA_VERSION } from '@lintwiki/storage';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined)));
});

async function root(withConfig = false): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-workspace-api-'));
  dirs.push(path);
  await mkdir(join(path, '.lintwiki'), { recursive: true });
  if (withConfig) {
    await writeFile(join(path, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
    await mkdir(join(path, 'sources'), { recursive: true });
    await mkdir(join(path, 'wiki'), { recursive: true });
  }
  return path;
}

async function request(server: Awaited<ReturnType<typeof startServer>>, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${server.url}${path}`, {
    method,
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe('workspace 初始化 API', () => {
  it('无 config 时可启动并报告 needsInit', async () => {
    const server = await startServer({ port: 0, token: 'token', workspace: await root(false) });
    try {
      const result = await request(server, '/api/status');
      expect(result.status).toBe(200);
      expect(result.body.needsInit).toBe(true);
      expect((result.body.versions as Record<string, unknown>).schema).toBe(SCHEMA_VERSION);
    } finally {
      await server.close();
    }
  });

  it('未初始化时只允许 workspace/init 相关接口', async () => {
    const server = await startServer({ port: 0, token: 'token', workspace: await root(false) });
    try {
      const result = await request(server, '/api/preview', 'POST');
      expect(result.status).toBe(400);
      expect(result.body.details).toBeDefined();
    } finally {
      await server.close();
    }
  });

  it('初始化后无需重启即可 status 变为可用', async () => {
    const workspace = await root(false);
    const server = await startServer({ port: 0, token: 'token', workspace });
    try {
      const initialized = await request(server, '/api/workspace/init', 'POST', { sources: 'notes', wiki: 'wiki' });
      expect(initialized.status).toBe(200);
      const status = await request(server, '/api/status');
      expect(status.body.needsInit).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('初始化拒绝目录逃逸和重复初始化', async () => {
    const workspace = await root(false);
    const server = await startServer({ port: 0, token: 'token', workspace });
    try {
      const bad = await request(server, '/api/workspace/init', 'POST', { sources: '../bad', wiki: 'wiki' });
      expect(bad.status).toBe(400);
      const good = await request(server, '/api/workspace/init', 'POST', { sources: 'sources', wiki: 'wiki' });
      expect(good.status).toBe(200);
      const duplicate = await request(server, '/api/workspace/init', 'POST', { sources: 'x', wiki: 'y' });
      expect(duplicate.status).toBe(400);
    } finally {
      await server.close();
    }
  });
});
