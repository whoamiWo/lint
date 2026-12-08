import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { isRealPathWithin, isWithinPath } from '@lintwiki/core/fs/path-guard';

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

/** 只有普通文件才可提供：目录、设备等一律当作不存在。 */
async function regularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * 静态资源只从构建目录读，且必须落在该目录内。
 * 未登录也能取到 HTML 壳，但数据接口仍需 token。
 * 任何异常都返回 undefined（交给调用方回 404），绝不向外抛：
 * 静态分支免 token，一次异常请求就能把长驻进程带走。
 */
export async function serveStatic(root: string, pathname: string): Promise<{ status: number; type: string; body: Buffer | string } | undefined> {
  if (!existsSync(root)) return undefined;
  const rootAbsolute = resolve(root);
  const relative = pathname === '/' || pathname === '' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = normalize(join(rootAbsolute, relative));

  if (!isWithinPath(rootAbsolute, target)) return undefined;

  let path = target;
  // 目录不能直接 readFile（EISDIR），必须先判定是普通文件。
  if (!(await regularFile(path))) {
    // SPA 回退仅限「无扩展名」的路径（前端路由）。带扩展名的请求（如
    // /assets/missing.js）缺失时必须 404：用 HTML 壳冒充脚本会让浏览器白屏，
    // 且因 200 状态码极难排查。
    if (extname(target).length > 0) return undefined;
    path = join(rootAbsolute, 'index.html');
    if (!(await regularFile(path))) return undefined;
  }

  // 静态资源免口令，文件或目录链接不能把 Web 根目录外的内容暴露出来。
  if (!isRealPathWithin(rootAbsolute, path)) return undefined;

  try {
    const body = await readFile(path);
    return { status: 200, type: MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', body };
  } catch {
    return undefined;
  }
}
