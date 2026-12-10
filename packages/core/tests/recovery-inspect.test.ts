import { describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { createJournal, loadJournal, markFailed, markFileWritten, markIndexed } from '@lintwiki/core/recovery/journal';
import { inspectRecovery } from '@lintwiki/core/recovery/inspect';
import { repairIndex } from '@lintwiki/core/recovery/repair-index';
import { DEFAULT_CONFIG } from '@lintwiki/core/config/schema';
import { SqliteStore } from '@lintwiki/storage';

const directories: string[] = [];
function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
const hashes = { A: hash('A'), B: hash('B'), AFTER: hash('AFTER'), H_OLD: hash('H_OLD'), H_NEW: hash('H_NEW'), OLD: hash('OLD'), H: hash('H') };
async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-inspect-'));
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

async function setupWorkspace(files: Record<string, string>) {
  const root = await tempDir();
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, 'wiki', path, '..'), { recursive: true });
    await writeFile(join(root, 'wiki', path), content);
  }
  return root;
}

describe('索引重建事务（S7.154）', () => {
  it('后续页面失败时先前页面和来源一并回滚', async () => {
    const root = await setupWorkspace({ 'a.md': 'new a', 'b.md': 'new b' });
    await writeFile(join(root, 'sources', 'a.md'), 'source');
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    vi.spyOn(store, 'upsertPage').mockImplementation(async (page) => {
      if (page.pageKey === 'b') throw new Error('injected failure');
      return store.transaction(() => originalPage(page));
    });
    const originalPage = Object.getPrototypeOf(store).upsertPage.bind(store) as typeof store.upsertPage;
    try {
      await expect(repairIndex({ store, config: DEFAULT_CONFIG, baseDir: root })).rejects.toThrow('injected failure');
      expect(await store.listPages()).toEqual([]);
      expect(await store.listSources()).toEqual([]);
    } finally {
      await store.close();
    }
  });
});

describe('损坏 journal 的结构校验（S7.152）', () => {
  it.each([
    { runId: 'different', planId: 'p', status: 'writing', startedAt: '2026-01-01', updatedAt: '2026-01-01', files: [] },
    { runId: 'broken', planId: 'p', status: 'writing', startedAt: '2026-01-01', updatedAt: '2026-01-01' },
  ])('语法正确但结构错误时以 DB_ERROR 拒绝', async (content) => {
    const root = await setupWorkspace({});
    await mkdir(join(root, '.lintwiki', 'recovery'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'recovery', 'run-broken.json'), JSON.stringify(content));
    await expect(loadJournal(root, 'broken')).rejects.toMatchObject({ code: 'DB_ERROR' });
  });
});

describe('journal 并发更新（S7.151）', () => {
  it('并发写入两个文件不会丢失其中一个 writtenAt', async () => {
    const root = await setupWorkspace({});
    await createJournal(root, {
      runId: 'concurrent', planId: 'plan-1', startedAt: new Date().toISOString(),
      files: [
        { path: 'a.md', beforeHash: null, afterHash: hashes.A },
        { path: 'b.md', beforeHash: null, afterHash: hashes.B },
      ],
    });
    await Promise.all([
      markFileWritten(root, 'concurrent', 'a.md'),
      markFileWritten(root, 'concurrent', 'b.md'),
    ]);
    const journal = await loadJournal(root, 'concurrent');
    expect(journal?.files.map((file) => file.writeStatus)).toEqual(['written', 'written']);
  });
});

describe('进行中恢复的并发保护（S7.150）', () => {
  for (const status of ['writing', 'indexed'] as const) {
    it(`${status} 不能被当成未应用而自动恢复`, async () => {
      const root = await setupWorkspace({});
      await createJournal(root, {
        runId: `live-${status}`, planId: 'plan-1', startedAt: new Date().toISOString(),
        files: [{ path: 'a.md', beforeHash: null, afterHash: hashes.AFTER }],
      });
      if (status === 'indexed') await markIndexed(root, 'live-indexed');
      const report = await inspectRecovery(root, { runId: `live-${status}`, hashOf: () => null });
      expect(report.status).toBe('failed_unsafe');
      expect(report.blockers.join('\n')).toContain('进行中');
    });
  }
});

describe('恢复检查 inspectRecovery', () => {
  it('文件为 afterHash 时判定可安全恢复（只重建索引）', async () => {
    const root = await setupWorkspace({ 'a.md': 'new content\n' });
    await createJournal(root, {
      runId: 'r1',
      planId: 'p1',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.H_OLD, afterHash: hashes.H_NEW }],
    });
    await markFailed(root, 'r1', '索引失败');

    const report = await inspectRecovery(root, { runId: 'r1', hashOf: () => hashes.H_NEW });
    expect(report.status).toBe('recoverable');
    expect(report.files[0]).toMatchObject({
      path: 'a.md',
      currentHash: hashes.H_NEW,
      state: 'after',
      action: 'rebuild-index',
    });
  });

  it('文件仍为 beforeHash 时判定未应用，不擅自写入', async () => {
    const root = await setupWorkspace({ 'a.md': 'old content\n' });
    await createJournal(root, {
      runId: 'r2',
      planId: 'p2',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.H_OLD, afterHash: hashes.H_NEW }],
    });
    await markFailed(root, 'r2', '写入前失败');

    const report = await inspectRecovery(root, { runId: 'r2', hashOf: () => hashes.H_OLD });
    expect(report.status).toBe('not_applied');
    expect(report.files[0]?.action).toBe('await-preview');
  });

  it('文件被再次修改时判定为不安全，禁止自动恢复', async () => {
    const root = await setupWorkspace({ 'a.md': 'manual edit\n' });
    await createJournal(root, {
      runId: 'r3',
      planId: 'p3',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.H_OLD, afterHash: hashes.H_NEW }],
    });
    await markFailed(root, 'r3', '写入后人工改动');

    const report = await inspectRecovery(root, { runId: 'r3', hashOf: () => 'H_MANUAL' });
    expect(report.status).toBe('failed_unsafe');
    expect(report.files[0]?.action).toBe('manual-intervention');
    expect(report.blockers.join(' ')).toContain('人工');
  });

  it('create-only 文件在写入前中断属于未应用而非不安全', async () => {
    const root = await setupWorkspace({});
    await createJournal(root, {
      runId: 'create-before', planId: 'p', startedAt: '1',
      files: [{ path: 'new.md', beforeHash: null, afterHash: hashes.H_NEW }],
    });
    await markFailed(root, 'create-before', 'rename 前中断');
    const report = await inspectRecovery(root, { runId: 'create-before', hashOf: () => null });
    expect(report.status).toBe('not_applied');
    expect(report.files[0]).toMatchObject({ state: 'before', action: 'await-preview' });
    expect(report.blockers).toEqual([]);
  });

  it('文件缺失时报告 blocked', async () => {
    const root = await setupWorkspace({});
    await createJournal(root, {
      runId: 'r4',
      planId: 'p4',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'gone.md', beforeHash: hashes.H_OLD, afterHash: hashes.H_NEW }],
    });
    await markFailed(root, 'r4', '文件缺失');

    const report = await inspectRecovery(root, { runId: 'r4', hashOf: () => null });
    expect(report.status).toBe('failed_unsafe');
    expect(report.files[0]?.state).toBe('missing');
    expect(report.blockers.length).toBeGreaterThan(0);
  });

  it('发现残留临时文件时仍可恢复，并如实报出数量', async () => {
    // 临时文件是写写中断的残留，可安全自动清理（见 recovery/temp-files.ts）。
    // 旧行为把它当阻断条件，于是一次强杀进程就让恢复永久不可用。
    const root = await setupWorkspace({ 'a.md': 'new\n' });
    await writeFile(join(root, 'wiki', 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000000'), 'partial');
    await createJournal(root, {
      runId: 'r5',
      planId: 'p5',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.OLD, afterHash: hashes.H_NEW }],
    });
    await markFailed(root, 'r5', '中断');

    const report = await inspectRecovery(root, { runId: 'r5', hashOf: () => hashes.H_NEW });
    expect(report.tempFiles.length).toBeGreaterThan(0);
    expect(report.status).toBe('recoverable');
  });

  it('journal 不存在时返回明确原因而不是抛异常', async () => {
    const root = await setupWorkspace({});
    const report = await inspectRecovery(root, { runId: 'ghost', hashOf: () => null });
    expect(report.status).toBe('missing-journal');
    expect(report.files).toEqual([]);
  });

  it('已完成 journal 不需要恢复', async () => {
    const root = await setupWorkspace({});
    await createJournal(root, {
      runId: 'r6', planId: 'p6', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: hashes.OLD, afterHash: hashes.H }],
    });
    const { markCompleted } = await import('@lintwiki/core/recovery/journal');
    await markCompleted(root, 'r6');

    const report = await inspectRecovery(root, { runId: 'r6', hashOf: () => hashes.H });
    expect(report.status).toBe('completed');
    expect(report.files).toEqual([]);
  });

  it('拒绝路径逃逸', async () => {
    const root = await setupWorkspace({});
    await createJournal(root, {
      runId: 'r7', planId: 'p7', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: '../outside.md', beforeHash: hashes.OLD, afterHash: hashes.H }],
    });

    const report = await inspectRecovery(root, { runId: 'r7', hashOf: () => hashes.H });
    expect(report.status).toBe('corrupt-journal');
    expect(report.blockers.join(' ')).toContain('损坏');
  });
});
