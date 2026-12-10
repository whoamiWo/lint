import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

/**
 * 判断 child 是否位于 parent 目录之内（含相等）。
 *
 * 所有「用户输入拼路径」的边界都应使用这个判断，而不是 startsWith：
 * - startsWith('C:\\w') 会被 'C:\\w-evil\\x' 这类兄弟目录前缀骗过；
 * - Windows 文件系统大小写不敏感，'C:\\Wiki' 与 'C:\\wiki' 必须视为同一目录；
 * - 两侧都先 resolve，..、重复分隔符与盘符差异都被归一。
 */
export function isWithinPath(parent: string, child: string, platform: NodeJS.Platform = process.platform): boolean {
  const normalize = (value: string): string => {
    const resolved = resolve(value);
    return platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const root = normalize(parent);
  const target = normalize(child);
  if (root === target) return true;
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  return target.startsWith(prefix);
}

/**
 * 在词法判断之上补一次 realpath 校验：符号链接可以把「看起来在工作区内」的路径
 * 指到工作区外（wiki/ 里的 junction、克隆仓库自带的链接）。
 *
 * 目标不存在时（新建文件）沿祖先向上找最近存在的目录再 realpath，
 * 因此「写入尚不存在的文件」同样受保护。
 * realpath 本身失败（无权限、跨盘冲突等）时按拒绝处理——宁可报错，不放过。
 */
export function isRealPathWithin(parent: string, child: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!isWithinPath(parent, child, platform)) return false;
  const real = (value: string): string | undefined => {
    try {
      return realpathSync.native(value);
    } catch {
      return undefined;
    }
  };
  const realParent = nearestRealPath(parent, real);
  if (realParent === undefined) return false;
  const realChild = nearestRealPath(child, real);
  if (realChild === undefined) return false;
  return isWithinPath(realParent, realChild, platform);
}

/** 从 target 向上找最近一个 realpath 成功的祖先，再把剩余（不存在）的段拼回去。 */
function nearestRealPath(target: string, real: (value: string) => string | undefined): string | undefined {
  const missing: string[] = [];
  let current = resolve(target);
  while (true) {
    const resolved = real(current);
    if (resolved !== undefined) return missing.length === 0 ? resolved : join(resolved, ...missing);
    const parent = dirname(current);
    if (parent === current) return undefined;
    missing.unshift(basename(current));
    current = parent;
  }
}
