import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { reclaimStaleLock } from '../src/adjudication/append';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

describe('裁决锁陈旧接管', () => {
  it('成功接管时原子移走旧锁，再删除私有接管文件', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-lock-'));
    directories.push(root);
    const lock = join(root, 'adjudications.jsonl.lock');
    await writeFile(lock, 'old-owner\n');
    expect(await reclaimStaleLock(lock, 'old-owner')).toBe(true);
    await expect(readFile(lock, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('锁身份变化时不接管或删除新持有者的锁', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-lock-'));
    directories.push(root);
    const lock = join(root, 'adjudications.jsonl.lock');
    await writeFile(lock, 'old-owner\n');
    const next = `${lock}.new`;
    await writeFile(next, 'new-owner\n');
    // 模拟 stat/read 与接管之间的 ABA：旧锁已释放，新持有者已创建锁。
    const before = readFile(lock, 'utf8');
    await rm(lock);
    await writeFile(lock, await readFile(next, 'utf8'));
    await before;
    expect(await reclaimStaleLock(lock, 'old-owner')).toBe(false);
    expect(await readFile(lock, 'utf8')).toBe('new-owner\n');
  });
});
