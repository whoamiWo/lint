import { describe, expect, it, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, type ServerInstance } from '../src/index';

const started: ServerInstance[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(started.splice(0).map((server) => server.close()));
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/**
 * fetch 不允许自定义 Host，而 rebinding 的关键就在 Host 上，
 * 所以这里用 node:http 直接写一个请求。
 */
function send(port: number, path: string, options: { host?: string; token?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (options.host !== undefined) headers.host = options.host;
    if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`;
    const request = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    request.on('error', reject);
    request.end();
  });
}

async function start(): Promise<ServerInstance> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-sec-'));
  directories.push(root);
  await mkdir(join(root, 'web'), { recursive: true });
  await writeFile(join(root, 'web', 'index.html'), '<!doctype html><div id="root"></div>', 'utf8');
  const server = await startServer({ port: 0, token: 'token', webRoot: join(root, 'web') });
  started.push(server);
  return server;
}

describe('本地服务的安全边界（S7.174）', () => {
  it('接口响应带 CSP、nosniff 与 frame-ancestors', async () => {
    const server = await start();
    const reply = await send(server.port, '/health', { token: 'token' });
    expect(reply.status).toBe(200);
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
    expect(reply.headers['x-frame-options']).toBe('DENY');
    expect(reply.headers['referrer-policy']).toBe('no-referrer');
    const csp = String(reply.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    // 脚本不允许内联：Wiki 内容注入不该拿到脚本上下文。
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  it('静态壳也带同一组安全头', async () => {
    const server = await start();
    const reply = await send(server.port, '/', { host: `127.0.0.1:${server.port}` });
    expect(reply.status).toBe(200);
    expect(reply.body).toContain('id="root"');
    expect(reply.headers['x-frame-options']).toBe('DENY');
    expect(String(reply.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
  });

  it('非本机 Host 一律 403，且在鉴权之前就拒绝', async () => {
    const server = await start();
    for (const host of ['evil.example', `evil.example:${server.port}`, 'attacker.test:7420']) {
      // 即使带上正确口令也不放行：能通过 rebinding 到达这里，口令迟早会被猜中。
      const reply = await send(server.port, '/health', { host, token: 'token' });
      expect(reply.status).toBe(403);
      expect(JSON.parse(reply.body).code).toBe('UNAUTHORIZED');
      expect(reply.body).not.toContain('uptimeMs');
    }
  });

  it('localhost 与 127.0.0.1 都能访问', async () => {
    const server = await start();
    for (const host of [`localhost:${server.port}`, `127.0.0.1:${server.port}`]) {
      const reply = await send(server.port, '/health', { host, token: 'token' });
      expect(reply.status).toBe(200);
      expect(JSON.parse(reply.body).ok).toBe(true);
    }
  });
});
