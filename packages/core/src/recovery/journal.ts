import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isRealPathWithin, isWithinPath } from '../fs/path-guard.js';
import { writeFileWithinRoot } from '../fs/atomic-write.js';
import { LintWikiError } from '../errors/codes.js';

const journalCreationQueues = new Map<string, Promise<unknown>>();

/** 创建目录与接管同一 runId 的更新队列，避免首次写入和标记完成交叉。 */
async function withJournalLock<T>(root: string, runId: string, operation: () => Promise<T>): Promise<T> {
  const key = journalPath(root, runId);
  const previous = journalCreationQueues.get(key) ?? Promise.resolve();
  const updated = previous.then(operation);
  const queued = updated.catch(() => undefined);
  journalCreationQueues.set(key, queued);
  void queued.then(() => {
    if (journalCreationQueues.get(key) === queued) journalCreationQueues.delete(key);
  });
  return updated;
}

const SHA256_HEX = /^[a-f0-9]{64}$/;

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

function assertRecoveryPath(root: string, target: string): void {
  if (!isWithinPath(join(root, '.lintwiki'), target)) {
    throw new LintWikiError('CONFIG_INVALID', { details: { path: target, reason: '恢复路径越出工作区。' } });
  }
}

export function journalPath(root: string, runId: string): string {
  // runId 来自 URL 段/CLI 参数，直接拼文件名会被 '..%2F..%2F..%2Fconfig'
  // 之类的输入穿越到 .lintwiki/recovery 之外，读写任意 *.json。
  // runId 只允许单段安全字符；用'..'额外兜底。
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId) || runId.includes('..')) {
    throw new LintWikiError('CONFIG_INVALID', {
      details: { runId, reason: 'runId 只能是字母、数字、下划线、点和短横线。' },
    });
  }
  const target = join(recoveryDir(root), `run-${runId}.json`);
  return target;
}

async function assertSafeRecoveryDirectory(root: string): Promise<void> {
  const directory = recoveryDir(root);
  try {
    if (!(await stat(directory)).isDirectory() || !isRealPathWithin(join(root, '.lintwiki'), directory)) {
      throw new LintWikiError('CONFIG_INVALID', { details: { path: directory, reason: '恢复目录不存在或是外部链接。' } });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

async function writeJsonAtomic(root: string, target: string, value: unknown): Promise<void> {
  try {
    await writeFileWithinRoot(join(root, '.lintwiki'), target, `${JSON.stringify(value, null, 2)}\n`);
  } catch (error) {
    throw error instanceof LintWikiError ? error : new LintWikiError('IO_ERROR', { cause: error, details: { path: target } });
  }
}

/**
 * apply 开始写文件之前创建。
 * journal 是恢复线索，不是内容真源：Markdown 始终优先。
 */
export async function createJournal(root: string, input: CreateJournalInput): Promise<RecoveryJournal> {
  return withJournalLock(root, input.runId, async () => {
    const existing = await readJournal(root, input.runId);
    if (existing.kind !== 'missing') {
      throw new LintWikiError('DB_ERROR', {
        detailMessage: '该运行已有恢复记录，请使用新的运行标识重试。',
        details: { runId: input.runId },
      });
    }
    const directory = join(root, '.lintwiki', 'recovery');
    await mkdir(directory, { recursive: true });
    if (!isRealPathWithin(join(root, '.lintwiki'), directory)) {
      throw new LintWikiError('CONFIG_INVALID', { details: { path: directory, reason: '恢复目录越出工作区。' } });
    }
    const journal: RecoveryJournal = {
      runId: input.runId,
      planId: input.planId,
      status: 'writing',
      startedAt: input.startedAt,
      updatedAt: input.startedAt,
      files: input.files.map((file) => ({ ...file, writeStatus: 'pending' as const })),
    };
    await writeJsonAtomic(root, journalPath(root, input.runId), journal);
    return journal;
  });
}

export async function loadJournal(root: string, runId: string): Promise<RecoveryJournal | undefined> {
  // 路径校验在 try 之外：非法 runId 不是「记录不存在」。
  const target = journalPath(root, runId);
  const outcome = await readJournal(root, runId);
  if (outcome.kind === 'missing') return undefined;
  if (outcome.kind === 'ok') return outcome.journal;
  throw new LintWikiError('DB_ERROR', {
    detailMessage: `恢复记录损坏或不可读，请检查 .lintwiki/recovery 下对应的 JSON 文件：${outcome.reason}`,
    details: { runId, path: target },
  });
}

// 单个 Node 进程内按 journal 串行化 read-modify-write，防止并行写文件时互相覆盖状态。
const journalUpdates = journalCreationQueues;

async function updateJournal(
  root: string,
  runId: string,
  mutate: (journal: RecoveryJournal) => RecoveryJournal,
): Promise<RecoveryJournal> {
  const key = journalPath(root, runId);
  const previous = journalUpdates.get(key) ?? Promise.resolve();
  const updated = previous.then(async () => {
    const current = await loadJournal(root, runId);
    if (!current) throw new Error(`找不到恢复记录：${runId}`);
    const next = mutate({ ...current, files: current.files.map((file) => ({ ...file })) });
    next.updatedAt = new Date().toISOString();
    await writeJsonAtomic(root, key, next);
    return next;
  });
  const queued = updated.catch(() => undefined);
  journalUpdates.set(key, queued);
  void queued.then(() => {
    if (journalUpdates.get(key) === queued) journalUpdates.delete(key);
  });
  return updated;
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

export async function markFilesWritten(
  root: string,
  runId: string,
  paths: readonly string[],
): Promise<RecoveryJournal> {
  const written = new Set(paths);
  return updateJournal(root, runId, (journal) => ({
    ...journal,
    files: journal.files.map((file) =>
      written.has(file.path) ? { ...file, writeStatus: 'written' } : file,
    ),
  }));
}

export async function markIndexed(root: string, runId: string): Promise<RecoveryJournal> {
  return updateJournal(root, runId, (journal) => ({ ...journal, status: 'indexed' }));
}

export async function markCompleted(root: string, runId: string): Promise<RecoveryJournal> {
  return updateJournal(root, runId, (journal) => {
    if (journal.status === 'completed') return journal;
    return { ...journal, status: 'completed', error: undefined };
  });
}

export async function markFailed(root: string, runId: string, reason: string): Promise<RecoveryJournal> {
  return updateJournal(root, runId, (journal) => {
    if (journal.status === 'completed') throw new Error('已完成的记录不能被标记为失败。');
    return { ...journal, status: 'failed_recoverable', error: reason };
  });
}

/** 恢复完成后写入，保留原始文件清单以便审计。 */
export async function markRecovered(root: string, runId: string): Promise<RecoveryJournal> {
  return updateJournal(root, runId, (journal) => ({ ...journal, status: 'recovered', error: undefined }));
}

/** 供 doctor 使用：列出所有 journal，失败记录优先。 */
/** 读 journal 的三态结果：不存在 / 内容损坏 / 正常。 */
export type JournalReadOutcome =
  | { kind: 'ok'; journal: RecoveryJournal }
  | { kind: 'missing' }
  | { kind: 'corrupt'; reason: string };

/**
 * 区分「文件不存在」与「内容损坏」。
 * loadJournal 把两者都压成 undefined，上层只能报「找不到记录」；
 * 但损坏的 journal 是可以手工抢救的，诊断必须说清楚。
 */
export async function readJournal(root: string, runId: string): Promise<JournalReadOutcome> {
  // 路径校验在 try 之外：非法 runId 的报错不能被当成「记录损坏」吞掉。
  const target = journalPath(root, runId);
  let raw: string;
  try {
    assertRecoveryPath(root, target);
    await assertSafeRecoveryDirectory(root);
  } catch (error) {
    if (error instanceof LintWikiError) throw error;
  }
  try {
    raw = await readFile(target, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return { kind: 'missing' };
    }
    return { kind: 'corrupt', reason: error instanceof Error ? error.message : '读取失败' };
  }
  try {
    const value = JSON.parse(raw) as Partial<RecoveryJournal>;
    if (!value || typeof value.runId !== 'string' || value.runId !== runId || typeof value.planId !== 'string' ||
      !['writing', 'indexed', 'completed', 'failed_recoverable', 'recovered'].includes(value.status ?? '') ||
      typeof value.startedAt !== 'string' || !Number.isFinite(Date.parse(value.startedAt)) ||
      typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) ||
      !Array.isArray(value.files) || value.files.some((file) => !file || typeof file.path !== 'string' ||
        file.path.length === 0 ||
        !isWithinPath(join(root, 'wiki'), resolve(root, 'wiki', file.path)) ||
        (file.beforeHash !== null && (typeof file.beforeHash !== 'string' || !SHA256_HEX.test(file.beforeHash))) ||
        typeof file.afterHash !== 'string' || !SHA256_HEX.test(file.afterHash) || !['pending', 'written', 'failed'].includes(file.writeStatus) ||
        (file.beforeHash === null && !['pending', 'written'].includes(file.writeStatus)))) {
      return { kind: 'corrupt', reason: 'journal 缺少必要字段或文件记录格式错误' };
    }
    return { kind: 'ok', journal: value as RecoveryJournal };
  } catch (error) {
    return { kind: 'corrupt', reason: error instanceof Error ? error.message : 'JSON 解析失败' };
  }
}

/** 列出恢复记录目录里的 run id（只看文件名，不解析内容，损坏的也能列出来）。 */
export async function listJournalRunIds(root: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  let names: string[];
  try {
    names = await readdir(recoveryDir(root));
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  return names
    .filter((name) => name.startsWith('run-') && name.endsWith('.json'))
    .map((name) => name.slice('run-'.length, -'.json'.length))
    .sort();
}

export async function listJournalFiles(root: string): Promise<RecoveryJournal[]> {
  const journals: RecoveryJournal[] = [];
  for (const runId of await listJournalRunIds(root)) {
    const outcome = await readJournal(root, runId);
    if (outcome.kind === 'ok') journals.push(outcome.journal);
    // 损坏记录不阻断 doctor 总览；指定 --run 时仍会得到明确的损坏诊断。
  }
  return journals.sort((left, right) => {
    const leftFailed = left.status === 'failed_recoverable' ? 0 : 1;
    const rightFailed = right.status === 'failed_recoverable' ? 0 : 1;
    return leftFailed - rightFailed || left.startedAt.localeCompare(right.startedAt);
  });
}

export async function removeJournal(root: string, runId: string): Promise<void> {
  await assertSafeRecoveryDirectory(root);
  await rm(journalPath(root, runId), { force: true });
}
