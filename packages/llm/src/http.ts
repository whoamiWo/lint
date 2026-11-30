import type { HttpClientOptions } from '@lintwiki/core/ports/llm';

export class ProviderHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ProviderHttpError';
  }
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
        signal: controller.signal,
      });
    } catch (error) {
      throw new ProviderHttpError(0, error instanceof Error && error.name === 'AbortError' ? '模型请求超时。' : '模型请求失败。');
    }
    if (!response.ok) throw new ProviderHttpError(response.status, `模型服务返回 HTTP ${response.status}。`);
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new ProviderHttpError(413, '模型响应超过允许大小。');
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new ProviderHttpError(502, '模型响应不是有效 JSON。');
    }
  } finally {
    clearTimeout(timer);
  }
}

export function parseStructuredContent(value: string): unknown {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(value.trim());
  const text = fenced?.[1] ?? value.trim();
  return JSON.parse(text) as unknown;
}
