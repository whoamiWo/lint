import { afterEach, describe, expect, it } from 'vitest';
import { startServer } from '../src/index';

describe('本地健康服务', () => {
  let closeServer: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  it('仅绑定 127.0.0.1，且有效 token 可读取 health', async () => {
    const instance = await startServer({ port: 0, token: 'test-token' });
    closeServer = instance.close;
    expect(instance.address).toBe('127.0.0.1');
    expect(instance.port).toBeGreaterThan(0);

    const response = await fetch(`${instance.url}/health`, {
      headers: { authorization: 'Bearer test-token' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  it('无效 token 返回 401 且不泄露内部信息', async () => {
    const instance = await startServer({ port: 0, token: 'secret' });
    closeServer = instance.close;

    const response = await fetch(`${instance.url}/health`);
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.code).toBe('UNAUTHORIZED');
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('未知路径返回结构化 404', async () => {
    const instance = await startServer({ port: 0, token: 'secret' });
    closeServer = instance.close;

    const response = await fetch(`${instance.url}/not-found`, {
      headers: { authorization: 'Bearer secret' },
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'NOT_FOUND' });
  });
});
