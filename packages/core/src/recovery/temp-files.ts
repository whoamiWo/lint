import { existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isRealPathWithin } from '../fs/path-guard.js';

/** 只允许 writeFileAtomic 实际生成的 `<目标>.lintwiki-tmp-<UUID>` 命名。 */
const TEMP_FILE = /\.lintwiki-tmp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 递归列出 wiki 目录下的临时文件（绝对路径）。 */
export async function findTempFiles(root: string, wikiDir?: string): Promise<string[]> {
  const wikiRoot = wikiDir ?? resolve(root, 'wiki');
  const result: string[] = [];

  async function walk(directory: string): Promise<void> {
    if (!existsSync(directory)) return;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (isRealPathWithin(wikiRoot, target)) await walk(target);
        continue;
      }
      if (TEMP_FILE.test(entry.name) && isRealPathWithin(wikiRoot, target)) result.push(target);
    }
  }

  await walk(wikiRoot);
  return result;
}

/**
 * 清理写入中断留下的临时文件。
 *
 * 临时文件是 `writeFileAtomic` 的同目录暂存文件，目标是先写临时再 rename 替换；
 * 进程被强杀时 rename 没发生，临时文件就留下来了。它不承载任何已完成内容，
 * 删除是安全的——正式页面要么是旧版本、要么已经 rename 成功。
 *
 * 必须清理的理由：这些文件不是 Markdown（不会被当页面），但会出现在用户的
 * wiki 目录里（例如用 Obsidian 打开时看到一堆垃圾文件），而且会让恢复流程
 * 一直判定为不安全，恢复功能永久不可用。
 */
export async function cleanupTempFiles(root: string, wikiDir?: string, relativePaths?: readonly string[]): Promise<number> {
  const files = await findTempFiles(root, wikiDir);
  const wikiRoot = wikiDir ?? resolve(root, 'wiki');
  const selected = relativePaths === undefined
    ? files
    : files.filter((file) => relativePaths.some((path) => file.startsWith(`${resolve(wikiRoot, path)}.lintwiki-tmp-`)));
  let removed = 0;
  for (const file of selected) {
    try {
      // 只删普通文件，避免误删同名目录。
      const info = await stat(file);
      if (!info.isFile() || !isRealPathWithin(wikiRoot, file)) continue;
      await rm(file, { force: true });
      removed += 1;
    } catch {
      // 被其他进程占用或已消失：留着不影响本次恢复。
    }
  }
  return removed;
}
