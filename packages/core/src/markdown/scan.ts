import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { isWithinPath } from '../fs/path-guard.js';

export interface ScannedFile {
  /** POSIX 分隔符的相对路径。 */
  path: string;
  contentHash: string;
  size: number;
  mtimeMs: number;
}

export interface ScanOptions {
  ignore?: readonly string[];
}

const MARKDOWN_EXTENSION = /\.md$/i;

function toPosix(path: string): string {
  return sep === '/' ? path : path.replaceAll(sep, '/');
}

/** 支持 `dir/**` 前缀排除与单文件名的路径匹配；不引入 glob 依赖。 */
export function isIgnored(relativePath: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    const normalized = pattern.replaceAll('\\', '/').replace(/\/$/, '');
    if (normalized.endsWith('/**')) {
      const prefix = normalized.slice(0, -3);
      return relativePath === prefix || relativePath.startsWith(`${prefix}/`);
    }
    if (normalized.includes('*')) {
      const escaped = normalized.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('**', '\u0000');
      const regex = new RegExp(`^${escaped.replaceAll('*', '[^/]*').replaceAll('\u0000', '.*')}$`);
      return regex.test(relativePath);
    }
    return relativePath === normalized;
  });
}

export function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

function isMissingDirectory(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

/**
 * 递归扫描 Markdown，按相对路径排序返回，保证结果稳定。
 * 内容哈希是唯一变更判定依据；mtime 仅作参考字段。
 */
export async function scanMarkdown(root: string, options: ScanOptions = {}): Promise<ScannedFile[]> {
  const ignore = options.ignore ?? [];
  const results: ScannedFile[] = [];
  let realRoot: string | undefined;

  async function walk(directory: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      // 根目录尚不存在（例如干净的首次 preview：还没生成任何页面）不是错误，
      // 扫描结果就是空集；子目录在遍历中消失同理（外部删除）。
      if (isMissingDirectory(error)) return;
      throw error;
    }
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      const relativePath = toPosix(relative(root, absolute));
      if (isIgnored(relativePath, ignore)) continue;

      let target = absolute;
      if (entry.isSymbolicLink()) {
        realRoot ??= await realpath(root);
        target = await realpath(absolute);
        if (!isWithinPath(realRoot, target)) {
          throw new Error(`来源 Markdown 符号链接越界，已拒绝：${relativePath}`);
        }
      }
      const targetStats = entry.isSymbolicLink() ? await stat(target) : undefined;
      if (entry.isDirectory() || targetStats?.isDirectory()) {
        await walk(target);
        continue;
      }
      if ((!entry.isFile() && !targetStats?.isFile()) || !MARKDOWN_EXTENSION.test(entry.name)) continue;

      const [buffer, stats] = await Promise.all([readFile(target), stat(target)]);
      results.push({
        path: relativePath,
        contentHash: sha256(buffer),
        size: buffer.byteLength,
        mtimeMs: Math.floor(stats.mtimeMs),
      });
    }
  }

  await walk(root);
  results.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return results;
}
