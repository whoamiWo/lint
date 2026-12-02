import { describe, expect, it } from 'vitest';
import { handleApi } from '../src/routes';
import { createRequestHandler } from '../src/app';

describe('HTTP 路由边界（S7.49）', () => {
  it('伪后缀路径不能触发裁决写操作', async () => {
    const result = await handleApi({} as never, { method: 'POST', path: '/api/nonexistent/claims/adjudicate', body: {} });
    expect(result.status).toBe(404);
    expect(result.body).toMatchObject({ code: 'NOT_FOUND' });
  });
  it('畸形 absolute-form URL 返回受控 400，而不是未处理拒绝', async () => {
    const handler = createRequestHandler({ token: 'token' });
    const writes: Array<{ status?: number; body?: string }> = [{}];
    await expect(handler(
      { url: 'http://[', method: 'GET', headers: {} } as never,
      { writeHead: (status: number) => { writes[0]!.status = status; }, end: (body?: string) => { writes[0]!.body = body; } } as never,
    )).resolves.toBeUndefined();
    expect(writes[0]?.status).toBe(400);
    expect(writes[0]?.body).toContain('CONFIG_INVALID');
  });
});
