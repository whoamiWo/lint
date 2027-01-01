import { APP_VERSION, ERROR_HTTP_STATUS, toPublicError } from '@lintwiki/core';
import { timingSafeEqual } from 'node:crypto';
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

/**
 * 所有响应共用的安全头。
 *
 * 服务只监听 127.0.0.1，但页面里渲染的是用户自己导入的 Markdown：
 * 一个 `<img onerror=...>` 在没有 CSP 时就能拿到页面脚本上下文，
 * 再以同源身份调写接口。script-src 'self' 让这种注入只能加载站内脚本。
 * style-src 保留 'unsafe-inline'：React 会写行内 style 属性，去掉会错版。
 */
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  // 启动 URL 带一次性口令；禁止把地址泄露给任何外部来源。
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
} as const;

/**
 * 只认本机主机名。
 * 服务绑在 127.0.0.1，但攻击者的域名可以解析到 127.0.0.1（DNS rebinding），
 * 这时浏览器发出的 Host 是攻击者域名——不校验就等于把本机服务交给任意网页。
 * Host 缺失（HTTP/1.0、单元测试构造的请求）直接放行：它构造不出 rebinding，
 * 而真实浏览器一定会发 Host。
 */
function isLocalHostHeader(host: string | undefined): boolean {
  if (host === undefined || host === '') return true;
  const name = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : (host.split(':')[0] ?? '');
  return name === '127.0.0.1' || name === 'localhost' || name === '::1';
}

function json(response: import('node:http').ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  if (response.headersSent || response.destroyed) return;
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  response.end(JSON.stringify(body));
}

/** POST 体上限：界面的所有写操作都是小型 JSON，1 MiB 绰绰有余。 */
const MAX_BODY_BYTES = 1024 * 1024;
// PDF 导入接口（base64 编码约放大 4/3）单独放宽到 24 MiB，其余接口仍保持 1 MiB。
const MAX_PDF_IMPORT_BODY_BYTES = 24 * 1024 * 1024;
// Obsidian 单文件上限 2MiB、前端每批 50 文件打包发送，HTTP 上限需容纳整批。
const MAX_OBSIDIAN_IMPORT_BODY_BYTES = 32 * 1024 * 1024;

type BodyResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: 'too-large' | 'invalid-json' };

async function readBody(request: import('node:http').IncomingMessage, limitBytes = MAX_BODY_BYTES): Promise<BodyResult> {
  const chunks: Buffer[] = [];
  let total = 0;
  // Content-Length 缺失时可使用分块传输；未发送首字节会让 for-await 永久等待。
  const timer = setTimeout(() => request.destroy(), 30_000);
  timer.unref();
  try {
    for await (const chunk of request) {
    total += (chunk as Buffer).length;
    if (total > limitBytes) {
      // 不再等待攻击者可能永不结束的剩余正文；响应发送后关闭连接。
      return { ok: false, reason: 'too-large' };
    }
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
  } finally {
    clearTimeout(timer);
  }
  if (chunks.length === 0) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown };
  } catch {
    return { ok: false, reason: 'invalid-json' };
  }
}

/** 长度不同时也做一次比较，避免用响应时间推断口令长度。 */
function tokenMatches(supplied: string | undefined, expected: string): boolean {
  if (supplied === undefined) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

export function createRequestHandler(options: RequestHandlerOptions) {
  const startedAt = options.startedAt ?? Date.now();
  const version = options.version ?? APP_VERSION;

  return async (
    request: import('node:http').IncomingMessage,
    response: import('node:http').ServerResponse,
  ): Promise<void> => {
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://127.0.0.1');
    } catch {
      json(response, ERROR_HTTP_STATUS.CONFIG_INVALID, {
        code: 'CONFIG_INVALID',
        message: '请求地址不是合法的 URL。',
        hint: '请从 LintWiki 启动时给出的地址重新打开界面。',
      });
      return;
    }

    // rebinding 请求不该有机会试口令，所以在鉴权之前就拒掉。
    if (!isLocalHostHeader(request.headers.host)) {
      json(response, 403, {
        code: 'UNAUTHORIZED',
        message: '请用本机地址打开界面。',
        hint: '请从 LintWiki 启动时给出的 127.0.0.1 地址重新打开界面。',
      });
      return;
    }

    // 静态壳免 token：浏览器首次访问无法带 header；数据接口仍逐个校验。
    // 静态分支同样必须包在错误边界内：它免 token，任何未处理异常都会带走进程。
    // HEAD 与 GET 同走静态分支（空正文）：探活/缓存工具不该被 401。
    if ((request.method === 'GET' || request.method === 'HEAD') && options.webRoot && !url.pathname.startsWith('/api/') && url.pathname !== '/health') {
      try {
        const asset = await serveStatic(options.webRoot, url.pathname);
        if (asset) {
          response.writeHead(asset.status, {
            ...SECURITY_HEADERS,
            'content-type': asset.type,
            'cache-control': 'no-store',
          });
          response.end(request.method === 'HEAD' ? undefined : asset.body);
          return;
        }
        // 带扩展名的缺失资源直接 404（见 static.ts：不回退 HTML 壳）；
        // 无扩展名的未知路径交给后面统一回 404。
        if (asset === undefined && /\.[a-z0-9]+$/i.test(url.pathname)) {
          json(response, 404, { code: 'NOT_FOUND', message: '请求的内容不存在。', hint: '请返回首页重新选择。' });
          return;
        }
      } catch {
        // 落到下面的鉴权/404，不把内部错误暴露给未带口令的请求。
      }
    }

    const authorization = request.headers.authorization;
    const suppliedToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined;

    if (!tokenMatches(suppliedToken, options.token)) {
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
      const declaredLength = Number(request.headers['content-length']);
      const bodyLimit = url.pathname === '/api/import/pdf'
        ? MAX_PDF_IMPORT_BODY_BYTES
        : url.pathname === '/api/import/obsidian'
          ? MAX_OBSIDIAN_IMPORT_BODY_BYTES
          : MAX_BODY_BYTES;
      if (Number.isFinite(declaredLength) && declaredLength > bodyLimit) {
        json(response, ERROR_HTTP_STATUS.PAYLOAD_TOO_LARGE, {
          code: 'PAYLOAD_TOO_LARGE',
          message: '这次请求的内容太大，已停止处理。',
          hint: '请减少请求内容后重试。',
        }, { connection: 'close' });
        // 预声明超限仍有可发送的 413；connection: close 随 writeHead 一起下发，避免 writeHead 后 setHeader 抛错跳过断连兜底。
        if (request.complete === true) request.resume();
        else {
          const timer = setTimeout(() => request.destroy(), 50);
          timer.unref();
        }
        return;
      }
      const bodyResult = request.method === 'POST'
        ? await readBody(request, bodyLimit)
        : { ok: true as const, value: {} };
      if (!bodyResult.ok) {
        if (bodyResult.reason === 'too-large') {
          response.setHeader('connection', 'close');
          response.once('finish', () => request.destroy());
          json(response, ERROR_HTTP_STATUS.PAYLOAD_TOO_LARGE, {
            code: 'PAYLOAD_TOO_LARGE',
            message: '这次请求的内容太大，已停止处理。',
            hint: '请减少请求内容后重试。',
          });
          return;
        }
        json(response, ERROR_HTTP_STATUS.CONFIG_INVALID, {
          code: 'CONFIG_INVALID',
          message: '请求内容不是合法的 JSON。',
          hint: '请刷新页面后重试。',
        });
        return;
      }
      const result = await handleApi(options.workspace, {
        method: request.method ?? 'GET',
        path: url.pathname,
        query: url.searchParams,
        body: bodyResult.value,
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
