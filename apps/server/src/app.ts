import { ERROR_HTTP_STATUS, toPublicError } from '@lintwiki/core';
import { handleApi } from './routes.js';
import { serveStatic } from './static.js';
import type { Workspace } from './workspace.js';

export interface RequestHandlerOptions {
  token: string;
  version?: string;
  startedAt?: number;
  workspace?: Workspace;
  /** 可选的 Web 构建目录；提供时同进程服务 UI。 */
  webRoot?: string;
}

function json(response: import('node:http').ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    // 启动 URL 带一次性口令；禁止把地址泄露给任何外部来源。
    'referrer-policy': 'no-referrer',
  });
  response.end(JSON.stringify(body));
}

async function readBody(request: import('node:http').IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return {};
  }
}

export function createRequestHandler(options: RequestHandlerOptions) {
  const startedAt = options.startedAt ?? Date.now();
  const version = options.version ?? '0.1.0';

  return async (
    request: import('node:http').IncomingMessage,
    response: import('node:http').ServerResponse,
  ): Promise<void> => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');

    // 静态壳免 token：浏览器首次访问无法带 header；数据接口仍逐个校验。
    if (request.method === 'GET' && options.webRoot && !url.pathname.startsWith('/api/') && url.pathname !== '/health') {
      const asset = await serveStatic(options.webRoot, url.pathname);
      if (asset) {
        response.writeHead(asset.status, {
          'content-type': asset.type,
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        });
        response.end(asset.body);
        return;
      }
    }

    const authorization = request.headers.authorization;
    const suppliedToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined;

    if (suppliedToken !== options.token) {
      json(response, 401, {
        code: 'UNAUTHORIZED',
        message: '访问被拒绝，本次会话的访问口令无效。',
        hint: '请从 LintWiki 启动时给出的地址重新打开界面。',
      });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      json(response, 200, { ok: true, version, uptimeMs: Math.max(0, Date.now() - startedAt) });
      return;
    }

    if (!options.workspace || !url.pathname.startsWith('/api/')) {
      json(response, 404, { code: 'NOT_FOUND', message: '请求的内容不存在。', hint: '请返回首页重新选择。' });
      return;
    }

    try {
      const result = await handleApi(options.workspace, {
        method: request.method ?? 'GET',
        path: url.pathname,
        query: url.searchParams,
        body: request.method === 'POST' ? await readBody(request) : {},
      });
      json(response, result.status, result.body);
    } catch (error) {
      const publicError = toPublicError(error);
      const status = error instanceof Error && 'code' in error
        ? ERROR_HTTP_STATUS[(error as { code: keyof typeof ERROR_HTTP_STATUS }).code] ?? 500
        : 500;
      json(response, status, publicError);
    }
  };
}
