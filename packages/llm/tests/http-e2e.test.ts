import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OpenAIExtractor } from '../src/openai';
import { OllamaExtractor } from '../src/ollama';
import { createExtractor } from '../src/factory';
import { withFallback } from '../src/fallback';
import { LocalDeterministicExtractor } from '../src/local-deterministic';

interface RecordedRequest {
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

interface Stub {
  url: string;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

const open: Stub[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((stub) => stub.close()));
});

/**
 * 真实 HTTP 服务：真实 socket、真实请求体，不使用 fake fetch。
 * 这样才验证连接、头、超时与解析逻辑。
 */
async function stubServer(handler: (request: RecordedRequest, response: ServerResponse) => void): Promise<Stub> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const recorded = { url: request.url ?? '', headers: request.headers, body };
      requests.push(recorded);
      handler(recorded, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const stub: Stub = {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
  open.push(stub);
  return stub;
}

const SOURCE = '# 缓存\n\n## 要点\n- 使用本地缓存。\n';

function chatResponse(content: string, usage?: { prompt_tokens: number; completion_tokens: number }) {
  return JSON.stringify({
    choices: [{ message: { content } }],
    ...(usage ? { usage } : {}),
  });
}

const CLAIMS_JSON = JSON.stringify({
  claims: [
    {
      subject: '缓存',
      predicate: 'has_detail',
      object: '使用本地缓存。',
      text: '使用本地缓存。',
      evidence: [{ sourcePath: 'cache.md', startLine: 4, endLine: 4, quote: '使用本地缓存。' }],
    },
  ],
});

describe('远端真实 HTTP 路径', () => {
  it('openai: 真实请求携带 authorization 与结构化解析', async () => {
    const stub = await stubServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(chatResponse(CLAIMS_JSON, { prompt_tokens: 120, completion_tokens: 45 }));
    });

    const extractor = new OpenAIExtractor({ provider: 'openai', baseUrl: stub.url, model: 'gpt-4o-mini', apiKey: 'sk-test-123' } as never);
    const result = await extractor.extract({
      sourcePath: 'cache.md',
      content: SOURCE,
      contentHash: 'hash',
      promptVersion: 'claims-v1',
    });

    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.url).toBe('/chat/completions');
    expect(stub.requests[0]?.headers.authorization).toBe('Bearer sk-test-123');
    expect(JSON.parse(stub.requests[0]?.body ?? '{}').model).toBe('gpt-4o-mini');

    expect(result.claims).toHaveLength(1);
    expect(result.provenance.provider).toBe('openai');
    expect(result.provenance.model).toBe('gpt-4o-mini');
    // 用量以服务端返回为准；成本按 gpt-4o-mini 的输入/输出双价（0.15 / 0.6）结算。
    expect(result.usage.inputTokens).toBe(120);
    expect(result.usage.outputTokens).toBe(45);
    expect(result.usage.estimatedCostUsd).toBeCloseTo((120 / 1_000_000) * 0.15 + (45 / 1_000_000) * 0.6, 10);
  });

  it('openai: 跨域重定向不转发 Authorization，且拒绝重定向响应', async () => {
    const target = await stubServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(chatResponse(CLAIMS_JSON));
    });
    const redirect = await stubServer((_request, response) => {
      response.writeHead(302, { location: `${target.url}/chat/completions` });
      response.end();
    });
    const extractor = new OpenAIExtractor({ baseUrl: redirect.url, model: 'm', apiKey: 'sk-test-secret' });

    await expect(extractor.extract({ sourcePath: 'cache.md', content: SOURCE, contentHash: 'h', promptVersion: 'claims-v1' }))
      .rejects.toThrow(/重定向/);
    expect(redirect.requests).toHaveLength(1);
    expect(target.requests).toHaveLength(0);
    expect(redirect.requests[0]?.headers.authorization).toBe('Bearer sk-test-secret');
  });

  it('openai: HTTP 500 抛出 ProviderHttpError', async () => {
    const stub = await stubServer((_request, response) => {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end('{"error":"boom"}');
    });
    const extractor = new OpenAIExtractor({ provider: 'openai', baseUrl: stub.url, model: 'm' } as never);

    await expect(
      extractor.extract({ sourcePath: 'cache.md', content: SOURCE, contentHash: 'h', promptVersion: 'claims-v1' }),
    ).rejects.toThrow(/HTTP 500/);
  });

  it('openai: 非 JSON 响应被拒绝', async () => {
    const stub = await stubServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('not json at all');
    });
    const extractor = new OpenAIExtractor({ provider: 'openai', baseUrl: stub.url, model: 'm' } as never);

    await expect(
      extractor.extract({ sourcePath: 'cache.md', content: SOURCE, contentHash: 'h', promptVersion: 'claims-v1' }),
    ).rejects.toThrow();
  });

  it('openai: 结构不合规的 claims 被 schema 拒绝', async () => {
    const stub = await stubServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(chatResponse(JSON.stringify({ claims: [{ subject: 'x' }] })));
    });
    const extractor = new OpenAIExtractor({ provider: 'openai', baseUrl: stub.url, model: 'm' } as never);

    await expect(
      extractor.extract({ sourcePath: 'cache.md', content: SOURCE, contentHash: 'h', promptVersion: 'claims-v1' }),
    ).rejects.toThrow();
  });

  it('HTTP 失败后回退本地，并标记 fallbackFrom', async () => {
    const stub = await stubServer((_request, response) => {
      response.writeHead(503);
      response.end('unavailable');
    });
    const guarded = withFallback(
      new OpenAIExtractor({ provider: 'openai', baseUrl: stub.url, model: 'm' } as never),
      new LocalDeterministicExtractor(),
    );

    const result = await guarded.extract({
      sourcePath: 'cache.md',
      content: SOURCE,
      contentHash: 'h',
      promptVersion: 'claims-v1',
    });

    expect(stub.requests).toHaveLength(1);
    expect(result.provenance.provider).toBe('local-deterministic');
    expect(result.provenance.fallbackFrom).toBe('openai');
    expect(result.provenance.model).toBeNull();
    expect(result.provenance.estimatedCostUsd).toBe(0);
    expect(result.claims.length).toBeGreaterThan(0);
  });

  it('ollama: 使用 /api/chat 且不需要密钥', async () => {
    const stub = await stubServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          message: { content: CLAIMS_JSON },
          prompt_eval_count: 80,
          eval_count: 20,
        }),
      );
    });
    const extractor = new OllamaExtractor({ provider: 'ollama', baseUrl: stub.url, model: 'llama3' } as never);

    const result = await extractor.extract({
      sourcePath: 'cache.md',
      content: SOURCE,
      contentHash: 'h',
      promptVersion: 'claims-v1',
    });

    expect(stub.requests[0]?.url).toBe('/api/chat');
    expect(stub.requests[0]?.headers.authorization).toBeUndefined();
    expect(result.usage.inputTokens).toBe(80);
    expect(result.claims).toHaveLength(1);
  });

  it('factory: local-deterministic 不建立任何连接', async () => {
    const stub = await stubServer((_request, response) => {
      response.writeHead(200);
      response.end('{}');
    });
    const extractor = createExtractor({ provider: 'local-deterministic', baseUrl: stub.url } as never);
    const result = await extractor.extract({
      sourcePath: 'cache.md',
      content: SOURCE,
      contentHash: 'h',
      promptVersion: 'claims-v1',
    });

    expect(stub.requests).toHaveLength(0);
    expect(result.provenance.provider).toBe('local-deterministic');
  });
});
