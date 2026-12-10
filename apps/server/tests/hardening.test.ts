import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_VERSION } from '@lintwiki/core';
import { startServer, type ServerInstance } from '../src/index';

describe('本地服务加固', () => {
  const servers: ServerInstance[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
    await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
  });

  async function boot(token = 'secret') {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-hardening-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await writeFile(
      join(root, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki' }),
    );
    const instance = await startServer({ port: 0, token, workspace: root });
    servers.push(instance);
    return instance;
  }

  function authed(url: string) {
    return { headers: { authorization: 'Bearer secret' } } as const;
  }

  it('/health 报告的应用版本与核心常量一致，不再有漂移', async () => {
    const instance = await boot();
    const response = await fetch(`${instance.url}/health`, authed(instance.url));
    const body = (await response.json()) as { version?: string };
    expect(body.version).toBe(APP_VERSION);
    expect(body.version).not.toBe('0.1.0');
  });

  it('超大体量的 POST 被拒绝为 413，不会耗尽内存', async () => {
    const instance = await boot();
    const big = 'x'.repeat(1024 * 1024 + 1);
    const response = await fetch(`${instance.url}/api/workspace/init`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify({ sources: 's', wiki: big }),
    });
    expect(response.status).toBe(413);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('非法 JSON 请求体返回 400，而不是被当成空请求悄悄处理', async () => {
    const instance = await boot();
    const response = await fetch(`${instance.url}/api/workspace/init`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: 'not json{{{',
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { code?: string; message?: string };
    expect(body.code).toBe('CONFIG_INVALID');
    expect(body.message).toContain('JSON');
  });

  it('长度不同的错误口令不会提前短路正常口令', async () => {
    const instance = await boot();
    for (const bad of ['a', 'x'.repeat(64), 'secres']) {
      const response = await fetch(`${instance.url}/health`, {
        headers: { authorization: `Bearer ${bad}` },
      });
      expect(response.status).toBe(401);
    }
    const good = await fetch(`${instance.url}/health`, authed(instance.url));
    expect(good.status).toBe(200);
  });

  it('合法的小型 JSON POST 仍然正常到达路由', async () => {
    const instance = await boot();
    const response = await fetch(`${instance.url}/api/open`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'unknown-target' }),
    });
    // 路由能收到请求并给出业务错误，而不是被网关层拦下。
    expect(response.status).toBe(400);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('CONFIG_INVALID');
  });
});
