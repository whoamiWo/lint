import type { HttpClientOptions } from '@lintwiki/core/ports/llm';

export class ProviderHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ProviderHttpError';
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  options: HttpClientOptions = {},
): Promise<unknown> {
  const fetcher = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxBytes = options.maxResponseBytes ?? 2_000_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch (error) {
      throw new ProviderHttpError(0, isAbort(error) ? '模型请求超时。' : '模型请求失败。');
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      controller.abort();
      throw new ProviderHttpError(502, '模型服务返回重定向，已停止请求。');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      controller.abort();
      throw new ProviderHttpError(response.status, `模型服务返回 HTTP ${response.status}。`);
    }

    // 流式读取：超限立即取消，内存峰值与响应体大小无关。
    // 读取阶段的超时（响应头已返回、body 卡住）同样是 AbortError，
    // 必须归一为可读的中文错误，否则裸 DOMException 会逃出错误分类。
    let text: string;
    try {
      const bytes = await readBodyBounded(response, maxBytes, controller);
      text = new TextDecoder().decode(bytes);
    } catch (error) {
      if (error instanceof ProviderHttpError) throw error;
      throw new ProviderHttpError(0, isAbort(error) ? '模型请求超时。' : '读取模型响应失败。');
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ProviderHttpError(502, '模型响应不是有效 JSON。');
    }
  } finally {
    clearTimeout(timer);
  }
}

function readWithAbort(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  // 响应头的超时信号不会自动中断已经拿到的流的读取（尤其是测试替身构造的 Response），
  // 必须自己把 abort 事件与 reader.read() 竞速，否则响应体卡住时永远不返回。
  if (signal.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'));
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => rejectPromise(new DOMException('aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    reader.read().then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolvePromise(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        rejectPromise(error);
      },
    );
  });
}

async function readBodyBounded(response: Response, maxBytes: number, controller: AbortController): Promise<Uint8Array> {
  if (!response.body) {
    // 无流环境（测试替身）：退化为整体读取，但仍按字节数判定。
    const text = await response.text();
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > maxBytes) throw new ProviderHttpError(413, '模型响应超过允许大小。');
    return bytes;
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await readWithAbort(reader, controller.signal);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        controller.abort();
        throw new ProviderHttpError(413, '模型响应超过允许大小。');
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

export function parseStructuredContent(value: string): unknown {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(value.trim());
  const text = fenced?.[1] ?? value.trim();
  return JSON.parse(text) as unknown;
}
