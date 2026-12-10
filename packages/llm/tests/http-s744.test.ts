import { describe, expect, it } from 'vitest';
import { postJson, ProviderHttpError } from '../src/http';

describe('响应体读取（S7.44）', () => {
  it('重定向响应不读取正文，取消后返回明确错误', async () => {
    let cancelled = false;
    const fetcher = (async (_url: string, init: RequestInit) => {
      expect(init.redirect).toBe('manual');
      const stream = new ReadableStream<Uint8Array>({
        start() {},
        cancel() { cancelled = true; },
      });
      return new Response(stream, { status: 302, headers: { location: 'https://elsewhere.test/' } });
    }) as typeof fetch;
    const failure = await postJson('https://api.test/x', {}, {}, { fetch: fetcher }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderHttpError);
    expect((failure as ProviderHttpError).status).toBe(502);
    expect((failure as ProviderHttpError).message).toContain('重定向');
    expect(cancelled).toBe(true);
  });

  it('响应体读取阶段超时，也要映射为可读的中文超时错误', async () => {
    const fetcher = (async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"partial":'));
          // 之后永远挂起，等待超时。
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const failure = await postJson('http://127.0.0.1:1/x', {}, {}, { fetch: fetcher, timeoutMs: 120 }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderHttpError);
    expect((failure as ProviderHttpError).status).toBe(0);
    expect((failure as ProviderHttpError).message).toContain('超时');
  });

  it('超过 maxResponseBytes 立即中断，不把完整响应体读完', async () => {
    let pulls = 0;
    let cancelled = false;
    const fetcher = (async () => {
      const chunk = new Uint8Array(1024);
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const failure = await postJson('http://127.0.0.1:1/x', {}, {}, { fetch: fetcher, maxResponseBytes: 4096 }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderHttpError);
    expect((failure as ProviderHttpError).status).toBe(413);
    expect(cancelled).toBe(true);
    // 4KB 上限 + 1 个发现超限的 chunk；绝不能把无穷流读完。
    expect(pulls).toBeLessThan(10);
  });
});
