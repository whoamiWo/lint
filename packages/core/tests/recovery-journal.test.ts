import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import {
  createJournal,
  journalPath,
  listJournalFiles,
  loadJournal,
  markCompleted,
  markFileWritten,
  markFailed,
} from '@lintwiki/core/recovery/journal';

const directories: string[] = [];
function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
const hashes = { H0: hash('H0'), H1: hash('H1'), H2: hash('H2'), H: hash('H'), OLD: hash('OLD') };
async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-journal-'));
  directories.push(path);
  return path;
}
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('recovery journal', () => {
  it('创建后状态为 writing，并记录待写文件', async () => {
    const root = await tempDir();
    const journal = await createJournal(root, {
      runId: 'run-1',
      planId: 'plan-1',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [
        { path: 'a.md', beforeHash: hashes.H0, afterHash: hashes.H1 },
        { path: 'b.md', beforeHash: null, afterHash: hashes.H2 },
      ],
    });

    expect(journal.status).toBe('writing');
    expect(journal.files).toHaveLength(2);
    expect(journal.files[0]?.writeStatus).toBe('pending');
    expect(await readFile(join(root, '.lintwiki', 'recovery', 'run-run-1.json'), 'utf8')).toContain('run-1');
  });

  it('逐文件标记写入后仍可读回', async () => {
    const root = await tempDir();
    await createJournal(root, {
      runId: 'run-2',
      planId: 'plan-2',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.H0, afterHash: hashes.H1 }],
    });
    await markFileWritten(root, 'run-2', 'a.md');

    const loaded = await loadJournal(root, 'run-2');
    expect(loaded?.files[0]?.writeStatus).toBe('written');
  });

  it('完成与失败状态互斥且都保留文件清单', async () => {
    const root = await tempDir();
    await createJournal(root, {
      runId: 'run-3',
      planId: 'plan-3',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: hashes.H1 }],
    });
    const completed = await markCompleted(root, 'run-3');
    expect(completed.status).toBe('completed');
    expect(completed.files).toHaveLength(1);
    await expect(markFailed(root, 'run-3', '不应覆盖已完成记录')).rejects.toThrow();

    await createJournal(root, {
      runId: 'run-4',
      planId: 'plan-4',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'b.md', beforeHash: null, afterHash: hashes.H2 }],
    });
    const failed = await markFailed(root, 'run-4', '写入中断');
    expect(failed.status).toBe('failed_recoverable');
    expect(failed.error).toBe('写入中断');
    expect(failed.files).toHaveLength(1);
  });

  it('可列出所有 journal，用于 doctor 检测', async () => {
    const root = await tempDir();
    await createJournal(root, {
      runId: 'run-a', planId: 'p', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.OLD, afterHash: hashes.H }],
    });
    await createJournal(root, {
      runId: 'run-b', planId: 'p', startedAt: '2026-01-01T00:00:01.000Z',
      files: [{ path: 'b.md', beforeHash: hashes.OLD, afterHash: hashes.H }],
    });
    await markFailed(root, 'run-b', 'boom');

    const all = await listJournalFiles(root);
    expect(all).toHaveLength(2);
    expect(all.filter((item) => item.status === 'failed_recoverable')).toHaveLength(1);
  });

  it('缺失 journal 返回 undefined 而不是抛异常', async () => {
    const root = await tempDir();
    expect(await loadJournal(root, 'missing')).toBeUndefined();
    expect(await listJournalFiles(root)).toEqual([]);
  });

  it('临时文件不会残留', async () => {
    const root = await tempDir();
    await createJournal(root, {
      runId: 'run-5', planId: 'p', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.OLD, afterHash: hashes.H }],
    });
    await markCompleted(root, 'run-5');
    const dir = join(root, '.lintwiki', 'recovery');
    expect(journalPath(root, 'run-5').startsWith(dir)).toBe(true);
    const { readdir } = await import('node:fs/promises');
    const files = await readdir(dir);
    expect(files.filter((name) => name.includes('.tmp'))).toEqual([]);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '.keep'), '');
  });
});
