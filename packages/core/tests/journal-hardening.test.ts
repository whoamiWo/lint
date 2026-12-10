import { describe, expect, it, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJournal, journalPath, loadJournal, markCompleted, markFailed, removeJournal } from '../src/recovery/journal';

const roots: string[] = [];
async function root(): Promise<string> { const value = await mkdtemp(join(tmpdir(), 'lintwiki-journal-hardening-')); roots.push(value); return value; }
afterEach(async () => { await Promise.all(roots.splice(0).map((value) => rm(value, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))); });

describe('恢复目录与状态转换防护', () => {
  it('recovery 是外部链接时创建、读取、删除全部拒绝', async () => {
    const base = await root();
    const outside = join(base, 'outside');
    await mkdir(join(base, 'workspace', '.lintwiki'), { recursive: true });
    await mkdir(outside);
    await symlink(outside, join(base, 'workspace', '.lintwiki', 'recovery'), process.platform === 'win32' ? 'junction' : 'dir');
    const workspace = join(base, 'workspace');
    const input = { runId: 'r', planId: 'p', startedAt: new Date().toISOString(), files: [] };
    await expect(createJournal(workspace, input)).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    await expect(loadJournal(workspace, 'r')).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    await expect(removeJournal(workspace, 'r')).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    await expect(readFile(join(outside, 'run-r.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('并发完成与失败不会把已完成状态回退', async () => {
    const workspace = await root();
    await mkdir(join(workspace, '.lintwiki'), { recursive: true });
    await createJournal(workspace, { runId: 'r', planId: 'p', startedAt: new Date().toISOString(), files: [] });
    const results = await Promise.allSettled([markCompleted(workspace, 'r'), markFailed(workspace, 'r', 'late failure')]);
    expect(results.some((result) => result.status === 'rejected')).toBe(true);
    expect((await loadJournal(workspace, 'r'))?.status).toBe('completed');
  });

  it('重复创建被拒绝且后续更新正常排队', async () => {
    const workspace = await root();
    const input = { runId: 'same', planId: 'p', startedAt: new Date().toISOString(), files: [] };
    expect((await createJournal(workspace, input)).status).toBe('writing');
    await expect(createJournal(workspace, input)).rejects.toMatchObject({ code: 'DB_ERROR' });
    await createJournal(workspace, { ...input, runId: 'fresh' });
    await expect(markCompleted(workspace, 'fresh')).resolves.toMatchObject({ status: 'completed' });
  });
});
