import { afterEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendAdjudicationToFile } from '../src/adjudication/append';
import { parseAdjudications } from '../src/adjudication/jsonl';
import type { AdjudicationEvent } from '../src/adjudication/types';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function dir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-jsonl-lock-'));
  directories.push(root);
  return root;
}

function event(index: number): AdjudicationEvent {
  return {
    id: `evt-${index}`,
    targetType: 'claim',
    targetKey: `claim-${index}`,
    decision: 'accept',
    actor: 'test',
    note: '',
    evidenceSnapshotHash: `snap-${index}`,
    createdAt: new Date(1_700_000_000_000 + index).toISOString(),
    payload: { text: `条目 ${index}`, sourcePath: 'a.md', startLine: 4, endLine: 4 },
  };
}

describe('JSONL 并发追加', () => {
  it('并发写入 50 条不丢行、不写坏', async () => {
    const root = await dir();
    const path = join(root, 'adjudications.jsonl');

    await Promise.all(Array.from({ length: 50 }, (_, index) => appendAdjudicationToFile(path, event(index))));

    const content = await readFile(path, 'utf8');
    const lines = content.split('\n').filter((line) => line.length > 0);
    expect(lines).toHaveLength(50);

    // 每一行都必须是完整合法 JSON
    const parsed = lines.map((line) => JSON.parse(line) as AdjudicationEvent);
    expect(new Set(parsed.map((item) => item.id)).size).toBe(50);
    expect(parseAdjudications(content)).toHaveLength(50);
    // 50 条并发要抢同一个文件锁，串行化后耗时随机器负载浮动；
    // 默认 10s 在慢机器上会偶发超时。
  }, 30_000);

  it('写入后不留下锁文件', async () => {
    const root = await dir();
    const path = join(root, 'adjudications.jsonl');
    await appendAdjudicationToFile(path, event(1));

    const files = await readdir(root);
    expect(files).toEqual(['adjudications.jsonl']);
  });

  it('格式错误的已有内容不会被静默覆盖', async () => {
    const root = await dir();
    const path = join(root, 'adjudications.jsonl');
    await writeFile(path, 'not-json-broken-line\n');

    await appendAdjudicationToFile(path, event(2));

    const content = await readFile(path, 'utf8');
    expect(content.startsWith('not-json-broken-line\n')).toBe(true);
    expect(content.split('\n').filter(Boolean)).toHaveLength(2);
  });

  it('目录不存在时自动创建', async () => {
    const root = await dir();
    const path = join(root, 'nested', 'deeper', 'adjudications.jsonl');
    await appendAdjudicationToFile(path, event(3));
    expect((await stat(path)).isFile()).toBe(true);
  });
});

describe('JSONL 锁的崩溃恢复', () => {
  it('陈旧的锁文件被视为崩溃残留并被接管', async () => {
    const root = await dir();
    const path = join(root, 'adjudications.jsonl');
    const lockPath = `${path}.lock`;
    await writeFile(lockPath, '999\nstale\n');
    // 把锁做成 5 分钟前的，模拟崩溃残留。
    const old = new Date(Date.now() - 5 * 60_000);
    await utimes(lockPath, old, old);

    // 若没有接管逻辑，这里会等满 10 秒后抛错。
    await appendAdjudicationToFile(path, event(9), { lockTimeoutMs: 2_000, staleLockMs: 30_000 });

    const content = await readFile(path, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    expect(lines.length).toBe(1);
    expect((JSON.parse(lines[0] ?? '') as { id?: string }).id).toBe('evt-9');
    expect(await readdir(root)).toEqual(['adjudications.jsonl']);
  });

  it('新鲜的锁文件仍然互斥，不会被误接管', async () => {
    const root = await dir();
    const path = join(root, 'adjudications.jsonl');
    await writeFile(`${path}.lock`, '123\nfresh\n');

    await expect(
      appendAdjudicationToFile(path, event(10), { lockTimeoutMs: 150, staleLockMs: 30_000 }),
    ).rejects.toThrow('等待裁决写入锁超时');

    // 未写入任何内容，锁文件保持原样留给持锁进程。
    await expect(readFile(path, 'utf8')).rejects.toThrow();
    expect(await readdir(root)).toEqual(['adjudications.jsonl.lock']);
  });
});

describe('锁释放只删自己的锁', () => {
  it('接管后的锁不会被原持有者误删', async () => {
    // 回归：finally 无条件 rm(lockPath)。
    // 进程 A 卡住超过陈旧阈值，B 接管并创建自己的锁；A 恢复后释放，
    // 删掉的其实是 B 的锁 —— 互斥彻底失效，第三方立刻能与 B 并发写。
    const { releaseLock, writeLock } = await import('../src/adjudication/append');
    const dir = await mkdtemp(join(tmpdir(), 'lintwiki-lock-owner-'));
    try {
      const lockPath = join(dir, 'adjudications.jsonl.lock');
      const mine = await writeLock(lockPath);
      expect(mine).toBeTruthy();

      // 模拟「别人接管」：内容换成对方的 token。
      await writeFile(lockPath, 'other-owner\n');
      await releaseLock(lockPath, mine!);

      // 别人的锁必须还在。
      expect(await readFile(lockPath, 'utf8')).toContain('other-owner');
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it('自己的锁会被清掉', async () => {
    const { releaseLock, writeLock } = await import('../src/adjudication/append');
    const dir = await mkdtemp(join(tmpdir(), 'lintwiki-lock-own-'));
    try {
      const lockPath = join(dir, 'adjudications.jsonl.lock');
      const token = await writeLock(lockPath);
      await releaseLock(lockPath, token!);
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it('并发追加不丢事件', async () => {
    const { appendAdjudicationToFile } = await import('../src/adjudication/append');
    const dir = await mkdtemp(join(tmpdir(), 'lintwiki-lock-concurrent-'));
    try {
      const path = join(dir, 'adjudications.jsonl');
      const event = (index: number) => ({
        id: `e${index}`,
        targetType: 'claim' as const,
        targetKey: `k${index}`,
        decision: 'accept' as const,
        actor: 'test',
        note: '',
        evidenceSnapshotHash: 'h',
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      await Promise.all(Array.from({ length: 20 }, (_unused, index) => appendAdjudicationToFile(path, event(index))));
      const lines = (await readFile(path, 'utf8')).trim().split('\n');
      expect(lines).toHaveLength(20);
      lines.forEach((line) => expect(() => JSON.parse(line)).not.toThrow());
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
