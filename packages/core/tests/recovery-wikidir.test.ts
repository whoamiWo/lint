import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJournal, markFailed } from '../src/recovery/journal';
import { inspectRecovery } from '../src/recovery/inspect';
import { findTempFiles } from '../src/recovery/temp-files';
import { sha256 } from '../src/markdown/scan';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('恢复流程尊重 config.wiki 目录名', () => {
  it('wiki 改名为 docs 时仍能判定可恢复并发现临时文件', async () => {
    // 回归：inspect/temp-files 曾硬编码 <root>/wiki，config.wiki 改成 docs
    // 后 hash 永远对不上，任何恢复都判 failed_unsafe，临时文件也找不到。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-wikidir-'));
    directories.push(root);
    const docs = join(root, 'docs');
    await mkdir(docs, { recursive: true });
    await writeFile(join(docs, 'a.md'), '# A\n', 'utf8');
    await writeFile(join(docs, 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000000'), 'partial');

    await createJournal(root, {
      runId: 'r-docs',
      planId: 'p1',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: sha256('# A\n'), afterHash: sha256('# A changed\n') }],
    });
    await markFailed(root, 'r-docs', '模拟进程中断后的可恢复记录');

    const report = await inspectRecovery(root, { runId: 'r-docs', wikiDir: docs });
    expect(report.status).toBe('not_applied');
    expect(report.tempFiles).toHaveLength(1);
    expect(report.tempFiles[0]?.endsWith('a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000000')).toBe(true);

    const found = await findTempFiles(root, docs);
    expect(found).toHaveLength(1);
  });

  it('不传 wikiDir 时保持旧的 <root>/wiki 行为', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-wikidir-default-'));
    directories.push(root);
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, 'wiki', 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000000'), 'x');
    expect(await findTempFiles(root)).toHaveLength(1);
  });
});
