import { describe, expect, it } from 'vitest';
import { createRequestHandler } from '../src/app';
import { EventEmitter } from 'node:events';
describe('HTTP Content-Length（S7.67）', () => {
  it('预声明超限的请求立即拒绝', async () => {
    const request = Object.assign(new EventEmitter(), { method: 'POST', url: '/api/workspace/init', headers: { authorization: 'Bearer token', 'content-length': '2000000' } });
    let status = 0; let body = '';
    const response = { writeHead(code: number) { status = code; }, setHeader() {}, end(chunk?: string) { body = chunk ?? ''; } };
    await createRequestHandler({ token: 'token', workspace: {} as never })(request as never, response as never);
    expect(status).toBe(413); expect(JSON.parse(body).code).toBe('PAYLOAD_TOO_LARGE');
  });
});
