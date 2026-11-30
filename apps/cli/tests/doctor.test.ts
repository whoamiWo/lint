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

  it('recover 未指定 runId 时拒绝并提示', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['doctor', '--recover'], output.io, root);

    expect(code).toBe(2);
    expect(output.stdout()).toContain('--run');
  });
});
