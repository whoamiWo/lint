import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { isWithinPath } from '@lintwiki/core/fs/path-guard';

export interface StaticOptions {
  /** Web 构建产物目录；不存在时不提供静态资源。 */
  root: string;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * 静态资源只从构建目录读，且必须落在该目录内。
 * 未登录也能取到 HTML 壳，但数据接口仍需 token。
 */
export async function serveStatic(root: string, pathname: string): Promise<{ status: number; type: string; body: Buffer | string } | undefined> {
  if (!existsSync(root)) return undefined;
  const rootAbsolute = resolve(root);
  const relative = pathname === '/' || pathname === '' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = normalize(join(rootAbsolute, relative));

  if (!isWithinPath(rootAbsolute, target)) return undefined;

  let path = target;
  if (!existsSync(path)) {
    // SPA 回退：未知路径交给前端路由。
    path = join(rootAbsolute, 'index.html');
    if (!existsSync(path)) return undefined;
  }

  const body = await readFile(path);
  return { status: 200, type: MIME[extname(path)] ?? 'application/octet-stream', body };
}
