import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LintWikiError } from '../errors/codes.js';
import { isRealPathWithin, isWithinPath } from './path-guard.js';

/**
 * 在已确认的目录边界内原子替换文件。临时文件与目标同目录，失败时清理。
 * 每次真实文件系统操作前后均检查 realpath，覆盖已存在链接与新建文件。
 * 恶意进程并发替换父目录仍需操作系统级目录句柄才能完全消除；此接口明确不信任工作区外的路径。
 */
export async function writeFileWithinRoot(root: string, target: string, content: string): Promise<void> {
  const reject = (): never => {
    throw new LintWikiError('CONFIG_INVALID', { details: { path: target, reason: '目标目录越出受控根目录。' } });
  };
  if (!isWithinPath(root, target) || !isRealPathWithin(root, target)) reject();
  await mkdir(dirname(target), { recursive: true });
  if (!isRealPathWithin(root, target)) reject();
  const temporary = `${target}.lintwiki-tmp-${randomUUID()}`;
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx' });
    if (!isRealPathWithin(root, temporary) || !isRealPathWithin(root, target)) reject();
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    if (error instanceof LintWikiError) throw error;
    throw new LintWikiError('IO_ERROR', { cause: error, details: { path: target } });
  }
}
