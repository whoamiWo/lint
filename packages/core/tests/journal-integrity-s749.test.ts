import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJournal, journalPath, markFailed } from '../src/recovery/journal';
import { inspectRecovery } from '../src/recovery/inspect';

describe('恢复 journal 完整性（S7.49）', () => {
  it('损坏记录不是不存在，且不能标记失败', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s749-'));
    try {
      await createJournal(root, { runId: 'a', planId: 'p', startedAt: 'now', files: [] });
      await writeFile(journalPath(root, 'a'), '{', 'utf8');
      await expect(markFailed(root, 'a', 'x')).rejects.toMatchObject({ code: 'DB_ERROR' });
    } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });
  it('文件名与内容 runId 不匹配时报告损坏', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s749-'));
    try {
      await createJournal(root, { runId: 'a', planId: 'p', startedAt: 'now', files: [] });
      await writeFile(journalPath(root, 'a'), JSON.stringify({ runId: 'b', planId: 'p', status: 'completed', startedAt: 'now', updatedAt: 'now', files: [] }), 'utf8');
      expect((await inspectRecovery(root, { runId: 'a' })).status).toBe('corrupt-journal');
    } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });
});
