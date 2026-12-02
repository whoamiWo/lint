import { existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** 原子写入用的临时文件标记，与 apply/apply-plan.ts、slice/apply.ts 保持一致。 */
const TEMP_MARKER = '.lintwiki-tmp-';

/** 递归列出 wiki 目录下的临时文件（绝对路径）。 */
export async function findTempFiles(root: string, wikiDir?: string): Promise<string[]> {
  const wikiRoot = wikiDir ?? resolve(root, 'wiki');
  const result: string[] = [];

  async function walk(directory: string): Promise<void> {
    if (!existsSync(directory)) return;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(target);
        continue;
      }
      if (entry.name.includes(TEMP_MARKER)) result.push(target);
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
export async function cleanupTempFiles(root: string, wikiDir?: string): Promise<number> {
  const files = await findTempFiles(root, wikiDir);
  let removed = 0;
  for (const file of files) {
    try {
      // 只删普通文件，避免误删同名目录。
      const info = await stat(file);
      if (!info.isFile()) continue;
      await rm(file, { force: true });
      removed += 1;
    } catch {
      // 被其他进程占用或已消失：留着不影响本次恢复。
    }
  }
  return removed;
}
