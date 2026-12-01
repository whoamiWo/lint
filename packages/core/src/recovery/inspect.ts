import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join, normalize, resolve } from 'node:path';
import { loadJournal } from './journal.js';
import { isWithinPath } from '../fs/path-guard.js';

export type RecoveryReportStatus = 'missing-journal' | 'completed' | 'recoverable' | 'not_applied' | 'failed_unsafe';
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
  /** 注入 hash 便于测试；生产默认读取 wiki 文件并计算 SHA-256。 */
  hashOf?: (relativePath: string) => Promise<string | null> | string | null;
}

async function defaultHash(root: string, relativePath: string): Promise<string | null> {
  const target = resolve(root, 'wiki', relativePath);
  const wikiRoot = resolve(root, 'wiki');
  if (!isWithinPath(wikiRoot, target) || !existsSync(target)) return null;
  const { sha256 } = await import('../markdown/scan.js');
  return sha256(await readFile(target));
}

async function findTempFiles(root: string): Promise<string[]> {
  const result: string[] = [];
  const wikiRoot = resolve(root, 'wiki');
  async function walk(directory: string): Promise<void> {
    if (!existsSync(directory)) return;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = join(directory, entry.name);
      if (entry.isDirectory()) await walk(target);
      else if (entry.name.includes('.lintwiki-tmp-')) result.push(target);
    }
  }
  await walk(wikiRoot);
  return result;
}

export async function inspectRecovery(root: string, options: InspectRecoveryOptions): Promise<RecoveryReport> {
  const journal = await loadJournal(root, options.runId);
  if (!journal) return { runId: options.runId, status: 'missing-journal', files: [], tempFiles: [], blockers: ['找不到 recovery journal。'] };
  if (journal.status === 'completed' || journal.status === 'recovered') {
    return { runId: journal.runId, planId: journal.planId, status: 'completed', files: [], tempFiles: [], blockers: [] };
  }

  const hashOf = options.hashOf ?? ((path: string) => defaultHash(root, path));
  const files: RecoveryFileReport[] = [];
  const blockers: string[] = [];

  for (const file of journal.files) {
    const target = normalize(resolve(root, 'wiki', file.path));
    const wikiRoot = normalize(resolve(root, 'wiki'));
    if (!isWithinPath(wikiRoot, target) || file.path.includes('..')) {
      files.push({ ...file, currentHash: null, state: 'invalid_path', action: 'manual-intervention' });
      blockers.push(`检测到越界路径：${file.path}`);
      continue;
    }
    const currentHash = await hashOf(file.path);
    const state: RecoveryFileState = currentHash === null
      ? 'missing'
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

  const tempFiles = await findTempFiles(root);
  if (tempFiles.length > 0) blockers.push(`存在未清理的临时文件：${tempFiles.length} 个`);

  let status: RecoveryReportStatus = 'recoverable';
  if (blockers.length > 0 || files.some((file) => file.state === 'invalid_path' || file.state === 'missing' || file.state === 'changed')) {
    status = 'failed_unsafe';
  } else if (files.every((file) => file.state === 'before')) {
    status = 'not_applied';
  }

  return { runId: journal.runId, planId: journal.planId, status, files, tempFiles, blockers };
}
