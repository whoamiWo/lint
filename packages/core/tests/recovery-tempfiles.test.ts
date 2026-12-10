import { createHash } from 'node:crypto';

const H_NEW = createHash('sha256').update('H_NEW').digest('hex');
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJournal, markFailed } from '../src/recovery/journal';
import { inspectRecovery } from '../src/recovery/inspect';
import { cleanupTempFiles, findTempFiles } from '../src/recovery/temp-files';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-temp-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'wiki', 'topics'), { recursive: true });
  return root;
}

describe('残留临时文件', () => {
  it('临时文件不该让恢复永久失效', async () => {
    // 回归：残留临时文件被当成 blocker，inspect 判 failed_unsafe，
    // 恢复接口直接 409 拒绝；而临时文件本来可以安全删除 ——
    // 一次强杀进程就让恢复功能永久不可用，用户只能手工找文件删。
    const root = await setup();
    await writeFile(join(root, 'wiki', 'a.md'), 'new\n');
    await writeFile(join(root, 'wiki', 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000000'), 'partial');
    await createJournal(root, {
      runId: 'r-temp',
      planId: 'p',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: null, afterHash: H_NEW }],
    });
    await markFailed(root, 'r-temp', '中断');

    const report = await inspectRecovery(root, { runId: 'r-temp', hashOf: () => H_NEW });
    // 文件本身处于安全状态：应当可恢复，同时把临时文件如实报出来。
    expect(report.status).toBe('recoverable');
    expect(report.tempFiles).toHaveLength(1);
  });

  it('清理只删除临时文件，不碰正式页面', async () => {
    const root = await setup();
    await writeFile(join(root, 'wiki', 'a.md'), '# A\n');
    await writeFile(join(root, 'wiki', 'topics', 'b.md'), '# B\n');
    await writeFile(join(root, 'wiki', 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000001'), 'x');
    await writeFile(join(root, 'wiki', 'topics', 'b.md.lintwiki-tmp-00000000-0000-4000-8000-000000000002'), 'y');

    const removed = await cleanupTempFiles(root);

    expect(removed).toBe(2);
    expect(await readdir(join(root, 'wiki'))).toEqual(['a.md', 'topics']);
    expect(await readdir(join(root, 'wiki', 'topics'))).toEqual(['b.md']);
    expect(existsSync(join(root, 'wiki', 'a.md'))).toBe(true);
  });

  it('只清理当前 journal 涉及文件，保留其他并发写入的临时文件', async () => {
    const root = await setup();
    await writeFile(join(root, 'wiki', 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000001'), 'x');
    await writeFile(join(root, 'wiki', 'topics', 'b.md.lintwiki-tmp-00000000-0000-4000-8000-000000000002'), 'in flight');
    const removed = await cleanupTempFiles(root, undefined, ['a.md']);
    expect(removed).toBe(1);
    expect(existsSync(join(root, 'wiki', 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000001'))).toBe(false);
    expect(existsSync(join(root, 'wiki', 'topics', 'b.md.lintwiki-tmp-00000000-0000-4000-8000-000000000002'))).toBe(true);
  });

  it('名称相似的用户备份不是本程序临时文件，绝不能删除', async () => {
    const root = await setup();
    const backup = join(root, 'wiki', 'notes.lintwiki-tmp-backup.txt');
    await writeFile(backup, '用户备份');
    await writeFile(join(root, 'wiki', 'a.md.lintwiki-tmp-123'), '旧命名示例');

    expect(await cleanupTempFiles(root)).toBe(0);
    expect(await readdir(join(root, 'wiki'))).toEqual(['a.md.lintwiki-tmp-123', 'notes.lintwiki-tmp-backup.txt', 'topics']);
  });

  it('Wiki 内目录 junction 不导致清理外部文件', async () => {
    const root = await setup();
    const outside = await mkdtemp(join(tmpdir(), 'lintwiki-temp-outside-'));
    directories.push(outside);
    const name = 'a.md.lintwiki-tmp-00000000-0000-4000-8000-000000000000';
    await writeFile(join(outside, name), 'user data');
    await symlink(outside, join(root, 'wiki', 'linked'), 'junction');
    expect(await findTempFiles(root, join(root, 'wiki'))).toEqual([]);
    expect(await cleanupTempFiles(root, join(root, 'wiki'))).toBe(0);
    expect(await readdir(outside)).toEqual([name]);
  });

  it('没有临时文件时返回 0，不报错', async () => {
    const root = await setup();
    await writeFile(join(root, 'wiki', 'a.md'), '# A\n');
    expect(await cleanupTempFiles(root)).toBe(0);
  });

  it('wiki 目录不存在时也不抛错', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-temp-empty-'));
    directories.push(root);
    expect(await cleanupTempFiles(root)).toBe(0);
  });
});
