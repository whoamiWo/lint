import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isWithinPath } from '../fs/path-guard.js';
import { randomUUID } from 'node:crypto';
import { LintWikiError } from '../errors/codes.js';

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
  // runId 来自 URL 段/CLI 参数，直接拼文件名会被 '..%2F..%2F..%2Fconfig'
  // 之类的输入穿越到 .lintwiki/recovery 之外，读写任意 *.json。
  // runId 只允许单段安全字符；用'..'额外兜底。
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId) || runId.includes('..')) {
    throw new LintWikiError('CONFIG_INVALID', {
      details: { runId, reason: 'runId 只能是字母、数字、下划线、点和短横线。' },
    });
  }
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
  // 路径校验在 try 之外：非法 runId 不是「记录不存在」。
  const target = journalPath(root, runId);
  try {
    return JSON.parse(await readFile(target, 'utf8')) as RecoveryJournal;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined;
    throw new LintWikiError('DB_ERROR', {
      detailMessage: '恢复记录损坏或不可读，请检查 .lintwiki/recovery 下对应的 JSON 文件。',
      cause: error,
      details: { runId },
    });
  }
}

// 单个 Node 进程内按 journal 串行化 read-modify-write，防止并行写文件时互相覆盖状态。
const journalUpdates = new Map<string, Promise<unknown>>();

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
    await writeJsonAtomic(key, next);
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
        !isWithinPath(join(root, 'wiki'), resolve(root, 'wiki', file.path)) ||
        (file.beforeHash !== undefined && file.beforeHash !== null && typeof file.beforeHash !== 'string') ||
        typeof file.afterHash !== 'string' || !['pending', 'written', 'failed'].includes(file.writeStatus))) {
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
  await rm(journalPath(root, runId), { force: true });
}
