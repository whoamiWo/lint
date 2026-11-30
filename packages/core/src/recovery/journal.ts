import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export type JournalStatus = 'writing' | 'indexed' | 'completed' | 'failed_recoverable' | 'recovered';
export type FileWriteStatus = 'pending' | 'written' | 'failed';

export interface JournalFile {
  /** 相对 wiki 根目录的路径。 */
  path: string;
  beforeHash: string | null;
  afterHash: string;
  writeStatus: FileWriteStatus;
}

export interface RecoveryJournal {
  runId: string;
  planId: string;
  status: JournalStatus;
  startedAt: string;
  updatedAt: string;
  files: JournalFile[];
  error?: string;
}

export interface CreateJournalInput {
  runId: string;
  planId: string;
  startedAt: string;
  files: Array<{ path: string; beforeHash: string | null; afterHash: string }>;
}

function recoveryDir(root: string): string {
  return join(root, '.lintwiki', 'recovery');
}

export function journalPath(root: string, runId: string): string {
  return join(recoveryDir(root), `run-${runId}.json`);
}

async function writeJsonAtomic(target: string, value: unknown): Promise<void> {
  const temporary = `${target}.tmp-${randomUUID()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temporary, target);
}

/**
 * apply 开始写文件之前创建。
 * journal 是恢复线索，不是内容真源：Markdown 始终优先。
 */
export async function createJournal(root: string, input: CreateJournalInput): Promise<RecoveryJournal> {
  await mkdir(recoveryDir(root), { recursive: true });
  const journal: RecoveryJournal = {
    runId: input.runId,
    planId: input.planId,
    status: 'writing',
    startedAt: input.startedAt,
    updatedAt: input.startedAt,
    files: input.files.map((file) => ({ ...file, writeStatus: 'pending' as const })),
  };
  await writeJsonAtomic(journalPath(root, input.runId), journal);
  return journal;
}

export async function loadJournal(root: string, runId: string): Promise<RecoveryJournal | undefined> {
  try {
    return JSON.parse(await readFile(journalPath(root, runId), 'utf8')) as RecoveryJournal;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined;
    return undefined;
  }
}

async function updateJournal(
  root: string,
  runId: string,
  mutate: (journal: RecoveryJournal) => RecoveryJournal,
): Promise<RecoveryJournal> {
  const current = await loadJournal(root, runId);
  if (!current) throw new Error(`找不到恢复记录：${runId}`);
  const next = mutate({ ...current, files: current.files.map((file) => ({ ...file })) });
  next.updatedAt = new Date().toISOString();
  await writeJsonAtomic(journalPath(root, runId), next);
  return next;
}

export async function markFileWritten(
  root: string,
  runId: string,
  path: string,
): Promise<RecoveryJournal> {
  return updateJournal(root, runId, (journal) => ({
    ...journal,
    files: journal.files.map((file) =>
      file.path === path ? { ...file, writeStatus: 'written' } : file,
    ),
  }));
}

export async function markIndexed(root: string, runId: string): Promise<RecoveryJournal> {
  return updateJournal(root, runId, (journal) => ({ ...journal, status: 'indexed' }));
}

export async function markCompleted(root: string, runId: string): Promise<RecoveryJournal> {
  const current = await loadJournal(root, runId);
  if (!current) throw new Error(`找不到恢复记录：${runId}`);
  if (current.status === 'completed') return current;
  return updateJournal(root, runId, (journal) => ({ ...journal, status: 'completed', error: undefined }));
}

export async function markFailed(root: string, runId: string, reason: string): Promise<RecoveryJournal> {
  const current = await loadJournal(root, runId);
  if (!current) throw new Error(`找不到恢复记录：${runId}`);
  if (current.status === 'completed') throw new Error('已完成的记录不能被标记为失败。');
  return updateJournal(root, runId, (journal) => ({
    ...journal,
    status: 'failed_recoverable',
    error: reason,
  }));
}

/** 恢复完成后写入，保留原始文件清单以便审计。 */
export async function markRecovered(root: string, runId: string): Promise<RecoveryJournal> {
  const current = await loadJournal(root, runId);
  if (!current) throw new Error(`找不到恢复记录：${runId}`);
  return updateJournal(root, runId, (journal) => ({ ...journal, status: 'recovered', error: undefined }));
}

/** 供 doctor 使用：列出所有 journal，失败记录优先。 */
export async function listJournalFiles(root: string): Promise<RecoveryJournal[]> {
  const { readdir } = await import('node:fs/promises');
  let names: string[];
  try {
    names = await readdir(recoveryDir(root));
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }

  const journals: RecoveryJournal[] = [];
  for (const name of names.filter((item) => item.startsWith('run-') && item.endsWith('.json')).sort()) {
    try {
      journals.push(JSON.parse(await readFile(join(recoveryDir(root), name), 'utf8')) as RecoveryJournal);
    } catch {
      // 损坏的 journal 不应阻塞 doctor；保持跳过并让上层提示。
    }
  }
  return journals.sort((left, right) => {
    const leftFailed = left.status === 'failed_recoverable' ? 0 : 1;
    const rightFailed = right.status === 'failed_recoverable' ? 0 : 1;
    return leftFailed - rightFailed || left.startedAt.localeCompare(right.startedAt);
  });
}

export async function removeJournal(root: string, runId: string): Promise<void> {
  await rm(journalPath(root, runId), { force: true });
}
