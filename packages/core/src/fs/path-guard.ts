import { resolve, sep } from 'node:path';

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
