import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AdjudicationEvent } from './types.js';

/** 单行 JSONL 编码，保证追加边界清晰。 */
export function adjudicationLine(event: AdjudicationEvent): string {
  return `${JSON.stringify(event)}\n`;
}

const LOCK_TIMEOUT_MS = 10_000;
const LOCK_RETRY_DELAY_MS = 25;

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 用独占创建文件实现跨进程互斥锁。
 * `flag: 'wx'` 在 Windows 与 POSIX 上都是原子操作：文件已存在即失败。
 */
async function acquireLock(lockPath: string, timeoutMs: number): Promise<void> {
  const startedAt = Date.now();
  while (true) {
    try {
      await writeFile(lockPath, `${process.pid}\n${randomUUID()}\n`, { flag: 'wx' });
      return;
    } catch (error) {
      if (Date.now() - startedAt > timeoutMs) {
        throw new Error(`等待裁决写入锁超时（${timeoutMs}ms）：${lockPath}`);
      }
      // 锁文件已存在：稍后重试
      await sleep(LOCK_RETRY_DELAY_MS + Math.floor(Math.random() * 20));
    }
  }
}

/**
 * 跨进程安全的 JSONL 追加。
 *
 * 单次 `appendFile` 写入一行且文件以 'a' 打开，天然保证不会被整文件覆盖；
 * 但多进程并发追加可能在某些平台上交错。锁文件把每次追加变成互斥操作，
 * 且只在 append 阶段持有（毫秒级），崩溃留下的锁文件会在下次超时后报错，
 * 不会静默损坏 JSONL。
 */
export async function appendAdjudicationToFile(path: string, event: AdjudicationEvent): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const lockPath = `${path}.lock`;
  await acquireLock(lockPath, LOCK_TIMEOUT_MS);
  try {
    await appendFile(path, adjudicationLine(event), { encoding: 'utf8', flag: 'a' });
  } finally {
    await rm(lockPath, { force: true });
  }
}
