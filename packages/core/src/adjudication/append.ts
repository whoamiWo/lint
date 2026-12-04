import { appendFile, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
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
 *
 * 锁内容写入持有者 token：陈旧接管后，原持有者仍可能恢复并跑 finally，
 * 若那时无条件删除锁文件，删掉的就是接管者的锁 —— 互斥归零。
 */

/** 创建一个带 token 的锁文件；成功返回 token，已被占用返回 undefined。 */
export async function writeLock(lockPath: string): Promise<string | undefined> {
  const token = `${process.pid}-${randomUUID()}`;
  try {
    await writeFile(lockPath, `${token}\n`, { flag: 'wx' });
    return token;
  } catch {
    return undefined;
  }
}

/** 只删除内容仍是自己的锁；锁已被接管则不动。 */
export async function releaseLock(lockPath: string, token: string): Promise<void> {
  try {
    const current = await readFile(lockPath, 'utf8');
    if (current.trim() !== token) return;
    await rm(lockPath, { force: true });
  } catch {
    // 锁文件已不存在或读不到：无需处理。
  }
}

export async function reclaimStaleLock(lockPath: string, expected: string): Promise<boolean> {
  const takeoverPath = `${lockPath}.takeover-${process.pid}-${randomUUID()}`;
  try {
    const current = await readFile(lockPath, 'utf8');
    if (current.trim() !== expected) return false;
    // 同一路径的原子 rename 接管：此后新持有者无法创建锁；
    // 即使此前发生过 ABA，也必须核对被移动文件，而不能删除新锁。
    await rename(lockPath, takeoverPath);
    const claimed = await readFile(takeoverPath, 'utf8');
    if (claimed.trim() !== expected) {
      await rename(takeoverPath, lockPath).catch(() => undefined);
      return false;
    }
    await rm(takeoverPath, { force: true });
    return true;
  } catch {
    await rm(takeoverPath, { force: true }).catch(() => undefined);
    return false;
  }
}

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
async function acquireLock(lockPath: string, timeoutMs: number, staleMs: number): Promise<string> {
  const startedAt = Date.now();
  while (true) {
    const token = await writeLock(lockPath);
    if (token !== undefined) return token;

    const age = await lockAgeMs(lockPath);
    if (age !== undefined && age > staleMs) {
      // 崩溃残留：先原子移走，再核对实际接管的文件身份。
      const observed = await readFile(lockPath, 'utf8').catch(() => undefined);
      if (observed === undefined || !await reclaimStaleLock(lockPath, observed.trim())) {
        if (Date.now() - startedAt > timeoutMs) {
          throw new Error(`等待裁决写入锁超时（${timeoutMs}ms）：${lockPath}`);
        }
        await sleep(LOCK_RETRY_DELAY_MS);
        continue;
      }
      continue;
    }
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`等待裁决写入锁超时（${timeoutMs}ms）：${lockPath}`);
    }
    await sleep(LOCK_RETRY_DELAY_MS + Math.floor(Math.random() * 20));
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
  const token = await acquireLock(lockPath, options.lockTimeoutMs ?? LOCK_TIMEOUT_MS, options.staleLockMs ?? STALE_LOCK_MS);
  try {
    const existing = await readFile(path, 'utf8').catch(() => '');
    for (const line of existing.split('\n')) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as { id?: unknown };
        if (parsed.id === event.id) {
          // 同 ID 只能代表同一事件。稳定冲突 ID 的重试可幂等返回，
          // 但同 ID 不同内容表示裁决身份碰撞，不能悄悄忽略。
          if (JSON.stringify(parsed) !== JSON.stringify(event)) {
            throw new Error(`裁决事件 ID 内容冲突：${event.id}`);
          }
          return;
        }
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('裁决事件 ID 内容冲突')) throw error;
        // 保留损坏行；lastByte 会先补换行，避免新事件被粘进去。
      }
    }
    // 自愈：上一行末尾的换行缺失时（手工编辑/崩溃），新事件会粘进旧行，
    // 导致解析器同时丢弃两条裁决。追加前先补齐。
    const tail = await lastByte(path);
    if (tail !== undefined && tail !== '\n') {
      await appendFile(path, '\n', { encoding: 'utf8', flag: 'a' });
    }
    await appendFile(path, adjudicationLine(event), { encoding: 'utf8', flag: 'a' });
  } finally {
    await releaseLock(lockPath, token);
  }
}

async function lastByte(path: string): Promise<string | undefined> {
  const handle = await open(path, 'r').catch(() => undefined);
  if (!handle) return undefined;
  try {
    const info = await handle.stat();
    if (info.size === 0) return undefined;
    const buffer = Buffer.alloc(1);
    await handle.read(buffer, 0, 1, info.size - 1);
    return buffer.toString('utf8');
  } finally {
    await handle.close().catch(() => undefined);
  }
}
