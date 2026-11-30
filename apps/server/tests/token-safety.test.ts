import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';

const TOKEN = 'b3f1c2d4e5a6978877665544332211ff';
const directories: string[] = [];
const open: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-token-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  return root;
}

async function serve(root: string) {
  const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
  open.push(instance.close);
  return instance;
}

describe('访问口令不外泄', () => {
  it('查询参数里的口令不被当作认证凭据', async () => {
    const instance = await serve(await workspace());
    const response = await fetch(`${instance.url}/api/status?token=${TOKEN}`);
    expect(response.status).toBe(401);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('UNAUTHORIZED');
  });

  it('JSON 响应带 no-referrer，避免地址栏口令泄露给外部', async () => {
    const instance = await serve(await workspace());
    const response = await fetch(`${instance.url}/health`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(response.status).toBe(200);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('401 响应体不包含口令', async () => {
    const instance = await serve(await workspace());
    const response = await fetch(`${instance.url}/api/status`, {
      headers: { authorization: 'Bearer wrong-token' },
    });
    const text = await response.text();
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('wrong-token');
  });

  it('口令必须是 Bearer 形式，其他方案被拒绝', async () => {
    const instance = await serve(await workspace());
    const response = await fetch(`${instance.url}/api/status`, {
      headers: { authorization: `Basic ${TOKEN}` },
    });
    expect(response.status).toBe(401);
  });
});
