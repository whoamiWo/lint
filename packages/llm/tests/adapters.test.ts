import { describe, expect, it, vi } from 'vitest';
import { AnthropicExtractor, LocalDeterministicExtractor, OllamaExtractor, OpenAIExtractor, ProviderHttpError, parseStructuredContent } from '../src/index';

const source = ['# 缓存决策', '', '## 决定', '- 使用本地缓存。', '- 十分钟过期。'].join('\n');

function jsonResponse(body: unknown, init: { status?: number } = {}): Response {
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { 'content-type': 'application/json' } });
}

const claimsPayload = JSON.stringify({
  claims: [
    {
      subject: '缓存',
      predicate: '过期时间',
      object: '十分钟',
      text: '缓存十分钟过期。',
      evidence: [{ sourcePath: 'a.md', startLine: 4, endLine: 4, quote: '十分钟过期。' }],
    },
  ],
});

describe('local-deterministic provider', () => {
  it('不发请求、不需要密钥，产出带行号证据的候选', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const extractor = new LocalDeterministicExtractor();
    const result = await extractor.extract({
      sourcePath: 'a.md', content: source, contentHash: 'hash', promptVersion: 'v1',
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.provenance.provider).toBe('local-deterministic');
    expect(result.provenance.model).toBeNull();
    expect(result.provenance.estimatedCostUsd).toBe(0);
    expect(result.claims[0]?.evidence[0]?.startLine).toBe(4);
    fetchSpy.mockRestore();
  });
});

describe('OpenAI 适配器', () => {
  it('解析 choices[0].message.content 并记录用量', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ choices: [{ message: { content: claimsPayload } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
    const extractor = new OpenAIExtractor({ baseUrl: 'https://api.test/v1', model: 'm', apiKey: 'k', fetch: fetchSpy as unknown as typeof fetch });
    const result = await extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' });

    expect(result.claims).toHaveLength(1);
    expect(result.usage.inputTokens).toBe(100);
    expect(result.provenance.model).toBe('m');
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer k');
  });

  it('非法用量被拒绝，不生成不可读的成本记录', async () => {
    const fetcher = (async () => jsonResponse({
      choices: [{ message: { content: claimsPayload } }],
      usage: { prompt_tokens: -1, completion_tokens: 1e100 },
    })) as unknown as typeof fetch;
    const extractor = new OpenAIExtractor({ baseUrl: 'https://api.test/v1', model: 'm', fetch: fetcher });
    await expect(extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' }))
      .rejects.toThrow(/用量/);
  });

  it('非 2xx 抛出可识别错误，不泄漏响应正文', async () => {
    const fetchSpy = vi.fn(async () => new Response('secret-internal-detail', { status: 401 }));
    const extractor = new OpenAIExtractor({ baseUrl: 'https://api.test/v1', model: 'm', apiKey: 'k', fetch: fetchSpy as unknown as typeof fetch });

    await expect(extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' }))
      .rejects.toThrowError(ProviderHttpError);
    try {
      await extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' });
    } catch (error) {
      expect(String(error)).not.toContain('secret-internal-detail');
    }
  });

  it('非 2xx 立即取消响应体，不遗留持续占用的连接', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start() {},
      cancel() { cancelled = true; },
    });
    const response = new Response(body, { status: 500 });
    const extractor = new OpenAIExtractor({ baseUrl: 'https://api.test/v1', model: 'm', fetch: (async () => response) as unknown as typeof fetch });
    await expect(extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' }))
      .rejects.toThrowError(/HTTP 500/);
    expect(cancelled).toBe(true);
  });

  it('超时被转成可读错误', async () => {
    const fetchSpy = vi.fn(async (_url: string, init: RequestInit) => {
      await new Promise((resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 200);
      });
      return jsonResponse({});
    });
    const extractor = new OpenAIExtractor({ baseUrl: 'https://api.test', model: 'm', fetch: fetchSpy as unknown as typeof fetch, timeoutMs: 10 });
    await expect(extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' }))
      .rejects.toThrowError(/超时/);
  });

  it('非法 JSON 与结构校验失败都被拒绝', async () => {
    const badJson = new OpenAIExtractor({ baseUrl: 'https://api.test', model: 'm', fetch: (async () => jsonResponse({ choices: [{ message: { content: 'not-json' } }] })) as unknown as typeof fetch });
    await expect(badJson.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' })).rejects.toThrow();

    const badShape = new OpenAIExtractor({ baseUrl: 'https://api.test', model: 'm', fetch: (async () => jsonResponse({ choices: [{ message: { content: '{"claims":[{"subject":1}]}' } }] })) as unknown as typeof fetch });
    await expect(badShape.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' })).rejects.toThrow();
  });

  it('响应体过大被拒绝', async () => {
    const huge = JSON.stringify({ choices: [{ message: { content: 'x'.repeat(5000) } }] });
    const extractor = new OpenAIExtractor({ baseUrl: 'https://api.test', model: 'm', fetch: (async () => new Response(huge, { status: 200 })) as unknown as typeof fetch, maxResponseBytes: 100 });
    await expect(extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' })).rejects.toThrowError(/超过允许大小/);
  });
});

describe('Anthropic 适配器', () => {
  it('合并 content[].text 并携带版本头', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ content: [{ type: 'text', text: claimsPayload }], usage: { input_tokens: 50, output_tokens: 10 } }));
    const extractor = new AnthropicExtractor({ baseUrl: 'https://api.test', model: 'claude', apiKey: 'k', fetch: fetchSpy as unknown as typeof fetch });
    const result = await extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' });

    expect(result.claims).toHaveLength(1);
    expect(result.provenance.provider).toBe('anthropic');
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/v1/messages');
    expect((init.headers as Record<string, string>)['anthropic-version']).toBeTruthy();
  });
});

describe('远端密钥传输安全', () => {
  it.each([
    ['OpenAI', OpenAIExtractor],
    ['Anthropic', AnthropicExtractor],
  ])('%s 在发送前拒绝非 loopback 的明文 HTTP，密钥不会交给 fetch', async (_name, Extractor) => {
    const fetchSpy = vi.fn(async () => jsonResponse({}));
    expect(() => new Extractor({ baseUrl: 'http://api.example.com', model: 'm', apiKey: 'secret', fetch: fetchSpy as unknown as typeof fetch }))
      .toThrow(/HTTPS|明文|loopback|本机/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['OpenAI', OpenAIExtractor],
    ['Anthropic', AnthropicExtractor],
  ])('%s 允许携带密钥访问 loopback HTTP', async (_name, Extractor) => {
    const fetchSpy = vi.fn(async () => jsonResponse({}));
    const extractor = new Extractor({ baseUrl: 'http://127.0.0.1:8080', model: 'm', apiKey: 'secret', fetch: fetchSpy as unknown as typeof fetch });

    await extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' }).catch(() => undefined);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});

describe('Ollama 适配器', () => {
  it('使用 /api/chat 且不需要密钥', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ message: { content: claimsPayload }, prompt_eval_count: 30, eval_count: 8 }));
    const extractor = new OllamaExtractor({ baseUrl: 'http://127.0.0.1:11434', model: 'llama', fetch: fetchSpy as unknown as typeof fetch });
    const result = await extractor.extract({ sourcePath: 'a.md', content: source, contentHash: 'h', promptVersion: 'v1' });

    expect(result.claims).toHaveLength(1);
    const [url] = fetchSpy.mock.calls[0] as unknown as [string];
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
  });
});

describe('结构化内容解析', () => {
  it('支持裸 JSON 与 fenced JSON', () => {
    expect(parseStructuredContent('{"claims":[]}')).toEqual({ claims: [] });
    expect(parseStructuredContent('```json\n{"claims":[]}\n```')).toEqual({ claims: [] });
  });
});
