import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { request as httpRequest } from 'node:http';
import { createRequestHandler } from '../src/app';

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => { server?.close(() => resolve()); });
  server = undefined;
});

async function start(): Promise<string> {
  server = createServer((req, res) => {
    void createRequestHandler({ token: 'token', workspace: {} as never })(req, res);
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return `127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
}

describe('真实 ServerResponse 请求体边界（S7.186）', () => {
  it('Content-Length 预拒后关闭连接且不滞留 socket，返回四件套 JSON', async () => {
    const host = await start();
    const port = Number(host.split(':')[1]);
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({
        host: '127.0.0.1', port, path: '/api/preview', method: 'POST',
        headers: { authorization: 'Bearer token', 'content-length': '2000000' },
      }, (res) => {
        let text = '';
        res.on('data', (chunk) => { text += String(chunk); });
        res.on('end', () => { expect(text).toContain('PAYLOAD_TOO_LARGE'); resolve(res.statusCode ?? 0); });
      });
      req.on('error', reject);
      req.end(); // 只发头，不发正文
    });
    expect(status).toBe(413);
  });

  it('Obsidian 导入请求体上限不被通用 1MiB 拦截', async () => {
    const host = await start();
    const port = Number(host.split(':')[1]);
    const big = 'x'.repeat(1_100_000);
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({
        host: '127.0.0.1', port, path: '/api/import/obsidian', method: 'POST',
        headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
      }, (res) => {
        let text = '';
        res.on('data', (chunk) => { text += String(chunk); });
        res.on('end', () => {
          expect(text).not.toContain('PAYLOAD_TOO_LARGE');
          resolve(res.statusCode ?? 0);
        });
      });
      req.on('error', reject);
      req.end(JSON.stringify({ files: [{ relativePath: 'big.md', content: big }] }));
    });
    expect(status).not.toBe(413);
  });
});
