import { appendFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AdjudicationEvent } from './types.js';

/** 单行 JSONL 编码，保证追加边界清晰。 */
export function adjudicationLine(event: AdjudicationEvent): string {
  return `${JSON.stringify(event)}\n`;
}

const LOCK_TIMEOUT_MS = 10_000;
const LOCK_RETRY_DELAY_MS = 25;
/** 超过这个年龄的锁文件视为进程崩溃残留，可以被接管。 */
const STALE_LOCK_MS = 30_000;

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 用独占创建文件实现跨进程互斥锁。
 * `flag: 'wx'` 在 Windows 与 POSIX 上都是原子操作：文件已存在即失败。
 */
async function lockAgeMs(lockPath: string): Promise<number | undefined> {
  try {
    const info = await stat(lockPath);
    return Date.now() - info.mtimeMs;
  } catch {
    return undefined;
  }
}

/**
 * 获取锁。锁文件存在时先看年龄：
 * 进程崩溃会留下锁文件；若不接管，之后所有裁决都要等满超时再失败，只能手工删文件。
 */
async function acquireLock(lockPath: string, timeoutMs: number, staleMs: number): Promise<void> {
  const startedAt = Date.now();
  while (true) {
    try {
      await writeFile(lockPath, `${process.pid}\n${randomUUID()}\n`, { flag: 'wx' });
      return;
    } catch {
      const age = await lockAgeMs(lockPath);
      if (age !== undefined && age > staleMs) {
        // 崩溃残留：先删掉，下一轮重新独占创建。
        await rm(lockPath, { force: true });
        continue;
      }
      if (Date.now() - startedAt > timeoutMs) {
        throw new Error(`等待裁决写入锁超时（${timeoutMs}ms）：${lockPath}`);
      }
      await sleep(LOCK_RETRY_DELAY_MS + Math.floor(Math.random() * 20));
    }
  }
}

/**
 * 跨进程安全的 JSONL 追加。
 *
 * 单次 `appendFile` 写入一行且文件以 'a' 打开，天然保证不会被整文件覆盖；
 * 但多进程并发追加可能在某些平台上交错。锁文件把每次追加变成互斥操作，
 * 且只在 append 阶段持有（毫秒级）。进程崩溃留下的锁文件会在超过阈值后被接管，
 * 避免一次崩溃就让后续所有裁决永久失败。
 */
export interface AppendOptions {
  /** 等待锁的超时；测试与特殊场景可调。 */
  lockTimeoutMs?: number;
  /** 锁文件被视为崩溃残留的年龄阈值。 */
  staleLockMs?: number;
}

export async function appendAdjudicationToFile(
  path: string,
  event: AdjudicationEvent,
  options: AppendOptions = {},
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const lockPath = `${path}.lock`;
  await acquireLock(lockPath, options.lockTimeoutMs ?? LOCK_TIMEOUT_MS, options.staleLockMs ?? STALE_LOCK_MS);
  try {
    await appendFile(path, adjudicationLine(event), { encoding: 'utf8', flag: 'a' });
  } finally {
    await rm(lockPath, { force: true });
  }
}
