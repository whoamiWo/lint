import { describe, expect, it, afterEach } from 'vitest';
import { SCHEMA_VERSION } from '@lintwiki/storage';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';
import { Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)));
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
  it('监听失败后关闭 SQLite，Windows 上可立即清理工作区', async () => {
    const first = await startServer({ port: 0, token: 'token', workspace: await root(true) });
    try {
      await expect(startServer({ port: first.port, token: 'token', workspace: await root(true) })).rejects.toThrow();
    } finally {
      await first.close();
    }
  });

  it('慢速请求不能无限阻止服务关闭和 SQLite 清理', async () => {
    const server = await startServer({ port: 0, token: 'token', workspace: await root(true) });
    const socket = new Socket();
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.connect(server.port, '127.0.0.1', resolve);
    });
    socket.write('POST /api/preview HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer token\r\nTransfer-Encoding: chunked\r\n\r\n1\r\n{\r\n');
    await delay(50);
    const started = Date.now();
    await server.close();
    expect(Date.now() - started).toBeLessThan(3000);
    socket.destroy();
  }, 5000);

  it('超过正文上限时不等待完整请求即可关闭服务', async () => {
    const server = await startServer({ port: 0, token: 'token', workspace: await root(true) });
    const socket = new Socket();
    socket.on('error', () => undefined);
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('error', reject);
        socket.connect(server.port, '127.0.0.1', resolve);
      });
      socket.write(`POST /api/preview HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer token\r\nContent-Length: ${1024 * 1024 + 1}\r\n\r\n{`);
      socket.on('data', () => undefined);
      await delay(100);
      const ended = socket.destroyed || socket.closed
        ? Promise.resolve()
        : new Promise<void>((resolve) => socket.once('close', resolve));
      await server.close();
      await Promise.race([
        ended,
        delay(1000).then(() => { throw new Error('关闭服务后客户端连接仍未结束'); }),
      ]);
    } finally {
      socket.destroy();
      await server.close();
    }
  });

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
