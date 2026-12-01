import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';

const TOKEN = 'test-token';
const directories: string[] = [];
const open: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

async function serveWithWeb() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-static-'));
  directories.push(root);
  await mkdir(join(root, 'web', 'assets'), { recursive: true });
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await writeFile(join(root, 'web', 'index.html'), '<!doctype html><title>LintWiki</title>');
  await writeFile(join(root, 'web', 'assets', 'app.js'), 'console.log("ok")');
  const instance = await startServer({ port: 0, token: TOKEN, workspace: root, webRoot: join(root, 'web') });
  open.push(instance.close);
  return instance;
}

describe('静态资源服务', () => {
  it('请求目录路径不会打死服务进程', async () => {
    // 回归：GET /assets/ 命中真实目录，readFile 抛 EISDIR；
    // 静态分支免 token 且在错误边界之外，单个请求就让长驻进程崩溃。
    const instance = await serveWithWeb();

    const directory = await fetch(`${instance.url}/assets/`);
    expect([200, 401, 404]).toContain(directory.status);
    expect(directory.status).not.toBe(500);

    const health = await fetch(`${instance.url}/health`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(health.status).toBe(200);
  });

  it('正常资源可免口令读取，且带正确的 content-type', async () => {
    const instance = await serveWithWeb();
    const asset = await fetch(`${instance.url}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await asset.text()).toBe('console.log("ok")');

    const shell = await fetch(`${instance.url}/some/unknown/route`);
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain('LintWiki');
  });

  it('编码的路径穿越仍然被拒绝，退回前端壳而不是泄露文件', async () => {
    const instance = await serveWithWeb();
    const escaped = await fetch(`${instance.url}/..%2f..%2fetc%2fpasswd`);
    expect(escaped.status).toBe(200);
    expect(await escaped.text()).toContain('LintWiki');
  });
});
