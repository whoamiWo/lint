import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { createJournal, journalPath, loadJournal, removeJournal } from '../src/recovery/journal';
import { inspectRecovery } from '../src/recovery/inspect';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('runId 只拼安全文件名', () => {
  it('包含路径分隔符或 .. 的 runId 一律拒绝，不拼进文件路径', async () => {
    // 回归：/api/recovery/<runId>/recover 的 URL 段 decode 后直接 join 进 journal 路径，
    // '..%2F..%2F..%2Fconfig' 之类可以读写 .lintwiki/recovery 之外的任意 *.json。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-runid-guard-'));
    directories.push(root);
    const bad = ['../evil', '..\\evil', 'a/b', 'a\\b', '..', 'a..b/../c', ''].filter((x) => x !== '');
    for (const runId of bad) {
      expect(() => journalPath(root, runId), `runId=${runId}`).toThrow();
      await expect(inspectRecovery(root, { runId })).rejects.toThrow();
      await expect(loadJournal(root, runId)).rejects.toThrow();
      await expect(removeJournal(root, runId)).rejects.toThrow();
      await expect(
        createJournal(root, { runId, planId: 'p', startedAt: '2026-01-01T00:00:00.000Z', files: [] }),
      ).rejects.toThrow();
    }
  });

  it('正常 runId（uuid / 短横线）不受影响', () => {
    expect(() => journalPath('/tmp/x', 'r-unsafe')).not.toThrow();
    expect(() => journalPath('/tmp/x', 'c6f1e2a4-3b7d-4f1e-9c0a-1234567890ab')).not.toThrow();
  });
});
