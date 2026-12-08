import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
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
  return { instance, root };
}

describe('静态资源服务', () => {
  it('请求目录路径不会打死服务进程', async () => {
    // 回归：GET /assets/ 命中真实目录，readFile 抛 EISDIR；
    // 静态分支免 token 且在错误边界之外，单个请求就让长驻进程崩溃。
    const { instance } = await serveWithWeb();

    const directory = await fetch(`${instance.url}/assets/`);
    expect([200, 401, 404]).toContain(directory.status);

    const health = await fetch(`${instance.url}/health`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(health.status).toBe(200);
  });

  it('正常资源可免口令读取，且带正确的 content-type', async () => {
    const { instance } = await serveWithWeb();
    const asset = await fetch(`${instance.url}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await asset.text()).toBe('console.log("ok")');

    const shell = await fetch(`${instance.url}/some/unknown/route`);
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain('LintWiki');
  });

  it('编码的路径穿越仍然被拒绝，退回前端壳而不是泄露文件', async () => {
    const { instance } = await serveWithWeb();
    const escaped = await fetch(`${instance.url}/..%2f..%2fetc%2fpasswd`);
    // 不泄露即达标：回退前端壳、404 或 401 都可以，绝不能读到目标文件。
    expect([200, 401, 404]).toContain(escaped.status);
    expect(await escaped.text()).not.toContain('root:');
  });

  it('HEAD 与 GET 同状态、空正文——探活/缓存工具不该被 401', async () => {
    const { instance } = await serveWithWeb();
    const head = await fetch(`${instance.url}/assets/app.js`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await head.text()).toBe('');

    const headShell = await fetch(`${instance.url}/`, { method: 'HEAD' });
    expect(headShell.status).toBe(200);
    expect(await headShell.text()).toBe('');
  });

  it('带扩展名的缺失资源回 404，不能用 HTML 壳冒充脚本', async () => {
    // 回归：/assets/missing.js 曾返回 200 text/html，浏览器把 HTML 当 JS 解析，
    // 静态白屏且因 200 状态码极难排查。
    const { instance } = await serveWithWeb();
    const missing = await fetch(`${instance.url}/assets/missing.js`);
    expect(missing.status).toBe(404);
  });

  it('静态目录的文件链接不能免口令读取根目录外文件', async () => {
    const { instance, root } = await serveWithWeb();
    const secret = join(root, 'secret.txt');
    await writeFile(secret, 'S7-SECRET');
    await symlink(secret, join(root, 'web', 'leak.js'));

    const response = await fetch(`${instance.url}/leak.js`);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('S7-SECRET');
  });

  it('静态目录的目录链接不能免口令读取根目录外文件', async () => {
    const { instance, root } = await serveWithWeb();
    const secret = join(root, 'secret.txt');
    await writeFile(secret, 'S7-DIR-SECRET');
    await symlink(root, join(root, 'web', 'assets', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');

    const response = await fetch(`${instance.url}/assets/linked/secret.txt`);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('S7-DIR-SECRET');
  });

  it('大写扩展名使用正确的 JavaScript MIME', async () => {
    const { root, instance } = await serveWithWeb();
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'APP.JS'), 'export const ok = true;');
    const response = await fetch(`${instance.url}/assets/APP.JS`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('静态响应带 x-content-type-options: nosniff', async () => {
    const { instance } = await serveWithWeb();
    const asset = await fetch(`${instance.url}/assets/app.js`);
    expect(asset.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
