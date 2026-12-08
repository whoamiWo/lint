import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runExtractCommand } from '../src/commands/extract';
import { SqliteStore } from '@lintwiki/storage/store';

const SECRET = 'sk-super-secret-value-1234';
const directories: string[] = [];
const servers: Array<() => Promise<void>> = [];

interface Stub {
  url: string;
  requests: Array<{ url: string; headers: IncomingMessage['headers']; body: string }>;
}

async function stubServer(reply: (response: ServerResponse) => void): Promise<Stub> {
  const requests: Stub['requests'] = [];
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      requests.push({ url: request.url ?? '', headers: request.headers, body });
      reply(response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  servers.push(() => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));
  return { url: `http://127.0.0.1:${port}`, requests };
}

function claimsBody(evidence: { startLine: number; endLine: number; quote: string }): string {
  return JSON.stringify({
    choices: [
      {
        message: {
          content: JSON.stringify({
            claims: [
              {
                subject: '缓存',
                predicate: 'has_detail',
                object: '使用本地缓存。',
                text: '使用远端模型抽取的结论。',
                evidence: [{ sourcePath: 'a.md', ...evidence }],
              },
            ],
          }),
        },
      },
    ],
    usage: { prompt_tokens: 200, completion_tokens: 60 },
  });
}

async function workspace(baseUrl: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-remote-e2e-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', providers: { default: 'openai', model: 'gpt-4o-mini', baseUrl } }),
  );
  await writeFile(join(root, 'sources', 'a.md'), '# 缓存\n\n## 要点\n- 使用本地缓存。\n');
  return root;
}

function capture() {
  let out = '';
  let err = '';
  return { io: { out: (text: string) => (out += text), err: (text: string) => (err += text) }, out: () => out, err: () => err };
}

beforeEach(() => {
  process.env.OPENAI_API_KEY = SECRET;
});
afterEach(async () => {
  delete process.env.OPENAI_API_KEY;
  await Promise.all(servers.splice(0).map((close) => close()));
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('extract 远端真实链路', () => {
  it('未授权时零网络请求', async () => {
    const stub = await stubServer((response) => {
      response.writeHead(200);
      response.end(claimsBody({ startLine: 4, endLine: 4, quote: '使用本地缓存。' }));
    });
    const root = await workspace(stub.url);
    const output = capture();

    const code = await runExtractCommand({ cwd: root, source: 'a.md', out: output.io.out, err: output.io.err });

    expect(code).toBe(2);
    expect(stub.requests).toHaveLength(0);
    expect(output.err()).toContain('--allow-remote');
    expect(output.out()).toBe('');
  });

  it('授权后发送真实请求并持久化远端 Claim 与用量', async () => {
    const stub = await stubServer((response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(claimsBody({ startLine: 4, endLine: 4, quote: '使用本地缓存。' }));
    });
    const root = await workspace(stub.url);
    const output = capture();

    const code = await runExtractCommand({
      cwd: root,
      source: 'a.md',
      allowRemote: true,
      persist: true,
      out: output.io.out,
      err: output.io.err,
    });

    expect(code).toBe(0);
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(output.out()).toContain('生成方式：openai');
    expect(output.out()).toContain('200 输入 / 60 输出');
    // 输入 200 tok × 0.15 + 输出 60 tok × 0.6 = 0.000066 美元（双价制，S7.44）
    expect(output.out()).toContain('0.000066');

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const claims = await store.listClaims('a');
    const provenance = (await store.listProvenance('a')).find((item) => item.blockKey === 'claims');
    await store.close();

    expect(claims).toHaveLength(1);
    expect(claims[0]?.text).toBe('使用远端模型抽取的结论。');
    expect(claims[0]?.provider).toBe('openai');
    expect(claims[0]?.sourcePath).toBe('a.md');
    expect(claims[0]?.startLine).toBe(4);
    expect(provenance?.provider).toBe('openai');
    expect(provenance?.model).toBe('gpt-4o-mini');
    expect(provenance?.inputTokens).toBe(200);
    expect(provenance?.outputTokens).toBe(60);
    // 输入 200 tok × 0.15 + 输出 60 tok × 0.6（双价制，S7.44）。
    expect(provenance?.estimatedCostUsd).toBeCloseTo(0.000066, 10);
  });

  it('密钥不出现在输出、错误与 JSONL 中', async () => {
    const stub = await stubServer((response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(claimsBody({ startLine: 4, endLine: 4, quote: '使用本地缓存。' }));
    });
    const root = await workspace(stub.url);
    const output = capture();

    await runExtractCommand({
      cwd: root,
      source: 'a.md',
      allowRemote: true,
      persist: true,
      out: output.io.out,
      err: output.io.err,
    });

    expect(output.out()).not.toContain(SECRET);
    expect(output.err()).not.toContain(SECRET);

    // 检查落盘的每个文本文件
    const files = await readdir(join(root, '.lintwiki'));
    for (const file of files) {
      if (file.endsWith('.sqlite') || file.endsWith('.sqlite-wal') || file.endsWith('.sqlite-shm')) continue;
      const content = await readFile(join(root, '.lintwiki', file), 'utf8').catch(() => '');
      expect(content).not.toContain(SECRET);
    }
  });

  it('远端失败回退本地并持久化 fallbackFrom', async () => {
    const stub = await stubServer((response) => {
      response.writeHead(500);
      response.end('{"error":"boom"}');
    });
    const root = await workspace(stub.url);
    const output = capture();

    const code = await runExtractCommand({
      cwd: root,
      source: 'a.md',
      allowRemote: true,
      persist: true,
      out: output.io.out,
      err: output.io.err,
    });

    expect(code).toBe(0);
    expect(stub.requests).toHaveLength(1);
    expect(output.out()).toContain('已从 openai 回退');

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const provenance = (await store.listProvenance('a')).find((item) => item.blockKey === 'claims');
    const claims = await store.listClaims('a');
    await store.close();

    expect(provenance?.provider).toBe('local-deterministic');
    expect(provenance?.estimatedCostUsd).toBe(0);
    expect(claims.length).toBeGreaterThan(0);
    expect(claims[0]?.provider).toBe('local-deterministic');
  });

  it('证据行号越界时不落库', async () => {
    const stub = await stubServer((response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(claimsBody({ startLine: 99, endLine: 99, quote: '使用本地缓存。' }));
    });
    const root = await workspace(stub.url);
    const output = capture();

    await expect(runExtractCommand({
      cwd: root,
      source: 'a.md',
      allowRemote: true,
      persist: true,
      out: output.io.out,
      err: output.io.err,
    })).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect(await store.listClaims('a')).toHaveLength(0);
    await store.close();
  });

  it('quote 与来源不符时不落库', async () => {
    const stub = await stubServer((response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(claimsBody({ startLine: 4, endLine: 4, quote: '这句话根本不存在于来源中。' }));
    });
    const root = await workspace(stub.url);
    const output = capture();

    await expect(runExtractCommand({
      cwd: root,
      source: 'a.md',
      allowRemote: true,
      persist: true,
      out: output.io.out,
      err: output.io.err,
    })).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect(await store.listClaims('a')).toHaveLength(0);
    await store.close();
  });
});
