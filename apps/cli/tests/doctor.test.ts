import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAsync } from '../src/index';
import { createJournal, markFailed, loadJournal } from '@lintwiki/core/recovery/journal';
import { sha256 } from '@lintwiki/core';

const directories: string[] = [];

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-doctor-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  return root;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

describe('doctor 命令', () => {
  it('没有待恢复记录时报告正常', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['doctor'], output.io, root);

    expect(code).toBe(0);
    expect(output.stdout()).toContain('没有发现待恢复记录');
  });

  it('--json 输出可解析且只读', async () => {
    const root = await workspace();
    await writeFile(join(root, 'wiki', 'a.md'), 'content\n');
    await createJournal(root, {
      runId: 'run-1', planId: 'p1', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: sha256('content\n') }],
    });
    await markFailed(root, 'run-1', '索引失败');

    const output = capture();
    const code = await runAsync(['doctor', '--run', 'run-1', '--json'], output.io, root);

    expect(code).toBe(0);
    const parsed = JSON.parse(output.stdout()) as { status: string; files: unknown[] };
    expect(parsed.status).toBe('recoverable');
    expect(parsed.files).toHaveLength(1);
  });

  it('recover 成功收口 journal，且不修改 Markdown', async () => {
    const root = await workspace();
    const pagePath = join(root, 'wiki', 'a.md');
    await writeFile(pagePath, 'generated content\n');
    await createJournal(root, {
      runId: 'run-2', planId: 'p2', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: sha256('generated content\n') }],
    });
    await markFailed(root, 'run-2', '索引失败');

    const output = capture();
    const code = await runAsync(['doctor', '--run', 'run-2', '--recover'], output.io, root);

    expect(code).toBe(0);
    expect(await readFile(pagePath, 'utf8')).toBe('generated content\n');
    expect((await loadJournal(root, 'run-2'))?.status).toBe('recovered');
  });

  it('显式 recover 能接管进程退出后遗留的 writing journal（S7.153）', async () => {
    const root = await workspace();
    await writeFile(join(root, 'wiki', 'a.md'), 'generated content\n');
    await createJournal(root, {
      runId: 'run-stale', planId: 'p', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: sha256('generated content\n') }],
    });
    const output = capture();
    expect(await runAsync(['doctor', '--run', 'run-stale', '--recover'], output.io, root)).toBe(0);
    expect((await loadJournal(root, 'run-stale'))?.status).toBe('recovered');
  });

  it('recover --json 输出机器可读的恢复结果', async () => {
    const root = await workspace();
    await writeFile(join(root, 'wiki', 'a.md'), 'generated content\n');
    await createJournal(root, {
      runId: 'run-json', planId: 'p', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: sha256('generated content\n') }],
    });
    await markFailed(root, 'run-json', '索引失败');
    const output = capture();
    expect(await runAsync(['doctor', '--run', 'run-json', '--recover', '--json'], output.io, root)).toBe(0);
    expect(JSON.parse(output.stdout())).toMatchObject({
      status: 'recovered', runId: 'run-json', markdownModified: false,
    });
    expect((await loadJournal(root, 'run-json'))?.status).toBe('recovered');
  });

  it('文件被人工再次修改时拒绝恢复', async () => {
    const root = await workspace();
    const pagePath = join(root, 'wiki', 'a.md');
    await writeFile(pagePath, 'manual edit\n');
    await createJournal(root, {
      runId: 'run-3', planId: 'p3', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: sha256('generated\n') }],
    });
    await markFailed(root, 'run-3', '中断');

    const output = capture();
    const code = await runAsync(['doctor', '--run', 'run-3', '--recover'], output.io, root);

    expect(code).toBe(2);
    expect(output.stdout()).toContain('failed_unsafe');
    expect(await readFile(pagePath, 'utf8')).toBe('manual edit\n');
    expect((await loadJournal(root, 'run-3'))?.status).toBe('failed_recoverable');
  });

  it('不带 --run 时列出实际存在的待恢复记录，而不是笼统说没有', async () => {
    // 回归：doctor 不带 --run 时无条件输出「没有发现待恢复记录」并返回 0，
    // 中断的 apply 永远无人发现；listJournalFiles 导出后零调用。
    const root = await workspace();
    await writeFile(join(root, 'wiki', 'a.md'), 'content\n');
    await createJournal(root, {
      runId: 'run-listed', planId: 'p1', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: sha256('content\n') }],
    });
    await markFailed(root, 'run-listed', '索引失败');

    const output = capture();
    const code = await runAsync(['doctor'], output.io, root);

    expect(code).toBe(0);
    expect(output.stdout()).toContain('run-listed');
    expect(output.stdout()).not.toContain('没有发现待恢复记录');
  });

  it('结构损坏的 journal 不阻断其他待恢复记录的总览', async () => {
    const root = await workspace();
    await mkdir(join(root, '.lintwiki', 'recovery'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'recovery', 'run-bad.json'), JSON.stringify({
      runId: 'bad', planId: 'p', status: 'writing', startedAt: '2026-01-01T00:00:00.000Z',
    }));
    await writeFile(join(root, 'wiki', 'a.md'), 'content\n');
    await createJournal(root, {
      runId: 'run-valid', planId: 'p1', startedAt: '2026-01-02T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: sha256('content\n') }],
    });

    const output = capture();
    const code = await runAsync(['doctor'], output.io, root);
    expect(code).toBe(0);
    expect(output.stdout()).toContain('run-valid');
    expect(output.stdout()).not.toContain('run-bad');
  });

  it('--mark-completed 对 not_applied 的记录也能安全收口，并写入 completed', async () => {
    // 回归：--mark-completed 被放在 status !== 'recoverable' 拒绝之后，
    // 最需要它的「文件未动」场景反而永远无法收口；且实际调用 markRecovered
    // 写成 'recovered'，与标志名和 markCompleted 语义不符。
    const root = await workspace();
    await writeFile(join(root, 'wiki', 'a.md'), 'old\n');
    await createJournal(root, {
      runId: 'run-untouched', planId: 'p1', startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: sha256('old\n'), afterHash: sha256('new\n') }],
    });
    await markFailed(root, 'run-untouched', '中断');

    const output = capture();
    const code = await runAsync(['doctor', '--run', 'run-untouched', '--mark-completed'], output.io, root);

    expect(code).toBe(0);
    expect((await loadJournal(root, 'run-untouched'))?.status).toBe('completed');
    expect(await readFile(join(root, 'wiki', 'a.md'), 'utf8')).toBe('old\n');
  });

  it('recover 未指定 runId 时拒绝并提示', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['doctor', '--recover'], output.io, root);

    expect(code).toBe(2);
    expect(output.stdout()).toContain('--run');
  });
});
