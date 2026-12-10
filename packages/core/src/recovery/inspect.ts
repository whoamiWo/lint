import { existsSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, normalize, resolve } from 'node:path';
import { readJournal } from './journal.js';
import { isRealPathWithin } from '../fs/path-guard.js';
import { findTempFiles } from './temp-files.js';

export type RecoveryReportStatus =
  | 'missing-journal'
  | 'corrupt-journal'
  | 'completed'
  | 'recoverable'
  | 'not_applied'
  | 'failed_unsafe';
export type RecoveryFileState = 'before' | 'after' | 'changed' | 'missing' | 'invalid_path';
export type RecoveryAction = 'rebuild-index' | 'await-preview' | 'manual-intervention' | 'blocked';

export interface RecoveryFileReport {
  path: string;
  beforeHash: string | null;
  afterHash: string;
  currentHash: string | null;
  state: RecoveryFileState;
  action: RecoveryAction;
}

export interface RecoveryReport {
  runId: string;
  planId?: string;
  status: RecoveryReportStatus;
  files: RecoveryFileReport[];
  tempFiles: string[];
  blockers: string[];
}

export interface InspectRecoveryOptions {
  runId: string;
  /** Wiki 目录绝对路径；未传时退回 `<root>/wiki`（旧行为）。 */
  wikiDir?: string;
  /** 注入 hash 便于测试；生产默认读取 wiki 文件并计算 SHA-256。 */
  hashOf?: (relativePath: string) => Promise<string | null> | string | null;
}

async function defaultHash(wikiDir: string, relativePath: string): Promise<string | null> {
  const target = resolve(wikiDir, relativePath);
  if (!isRealPathWithin(wikiDir, target) || !existsSync(target)) return null;
  const info = await stat(target);
  if (!info.isFile()) return null;
  const { sha256 } = await import('../markdown/scan.js');
  try { return sha256(await readFile(target)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

export async function inspectRecovery(root: string, options: InspectRecoveryOptions): Promise<RecoveryReport> {
  // config.wiki 可改名（docs/ 等），硬编码 'wiki' 会让 hash 永远对不上，
  // 任何恢复都被判 failed_unsafe，临时文件也永远清不掉。
  const wikiDir = normalize(options.wikiDir ?? resolve(root, 'wiki'));
  const outcome = await readJournal(root, options.runId);
  if (outcome.kind === 'missing') {
    return { runId: options.runId, status: 'missing-journal', files: [], tempFiles: [], blockers: ['找不到这次写入的记录。'] };
  }
  // 记录损坏与记录不存在是两回事：前者还能手工抢救，不能笼统报「找不到」。
  if (outcome.kind === 'corrupt') {
    const tempFiles = await findTempFiles(root, wikiDir);
    return {
      runId: options.runId,
      status: 'corrupt-journal',
      files: [],
      tempFiles,
      blockers: [
        `这次写入的记录文件已损坏（${outcome.reason}）。` +
          '可以删掉 .lintwiki/recovery 下对应的记录文件，再重新预览并应用。',
      ],
    };
  }
  const journal = outcome.journal;
  if (journal.runId !== options.runId) {
    const tempFiles = await findTempFiles(root, wikiDir);
    return {
      runId: options.runId,
      status: 'corrupt-journal',
      files: [],
      tempFiles,
      blockers: ['恢复记录的文件名与内容标识不一致，请检查对应 JSON 文件后重试。'],
    };
  }
  if (journal.status === 'completed' || journal.status === 'recovered') {
    const tempFiles = await findTempFiles(root, wikiDir);
    return { runId: journal.runId, planId: journal.planId, status: 'completed', files: [], tempFiles, blockers: [] };
  }
  if (journal.status === 'writing' || journal.status === 'indexed') {
    const tempFiles = await findTempFiles(root, wikiDir);
    return {
      runId: journal.runId, planId: journal.planId, status: 'failed_unsafe',
      files: [], tempFiles,
      blockers: ['这次运行仍处于进行中状态，不能自动恢复；请等待运行结束。若进程已退出，请先执行 doctor --recover 将其标记为可恢复。'],
    };
  }

  const hashOf = options.hashOf ?? ((path: string) => defaultHash(wikiDir, path));
  const files: RecoveryFileReport[] = [];
  const blockers: string[] = [];

  for (const file of journal.files) {
    const target = normalize(resolve(wikiDir, file.path));
    const wikiRoot = wikiDir;
    if (!isRealPathWithin(wikiRoot, target) || file.path.includes('..')) {
      files.push({ ...file, currentHash: null, state: 'invalid_path', action: 'manual-intervention' });
      blockers.push(`检测到越界路径：${file.path}`);
      continue;
    }
    let currentHash: string | null;
    try { currentHash = await hashOf(file.path); }
    catch (error) {
      files.push({ ...file, currentHash: null, state: 'missing', action: 'manual-intervention' });
      blockers.push(`无法读取恢复文件 ${file.path}：${error instanceof Error ? error.message : '未知错误'}`);
      continue;
    }
    const state: RecoveryFileState = currentHash === null
      ? file.beforeHash === null ? 'before' : 'missing'
      : currentHash === file.afterHash
        ? 'after'
        : currentHash === file.beforeHash
          ? 'before'
          : 'changed';
    const action: RecoveryAction = state === 'after'
      ? 'rebuild-index'
      : state === 'before'
        ? 'await-preview'
        : 'manual-intervention';
    files.push({ ...file, currentHash, state, action });
    if (state === 'missing') blockers.push(`文件缺失：${file.path}`);
    if (state === 'changed') blockers.push(`文件已被再次人工修改：${file.path}`);
  }

  // 临时文件不算 blocker：它们是写入中断的残留，可安全自动清理（见 cleanupTempFiles）。
  // 把它们当阻断条件会让一次强杀进程永久废掉恢复功能。
  const tempFiles = await findTempFiles(root, wikiDir);

  let status: RecoveryReportStatus = 'recoverable';
  if (blockers.length > 0 || files.some((file) => file.state === 'invalid_path' || file.state === 'missing' || file.state === 'changed')) {
    status = 'failed_unsafe';
  } else if (files.every((file) => file.state === 'before')) {
    status = 'not_applied';
  }

  return { runId: journal.runId, planId: journal.planId, status, files, tempFiles, blockers };
}
