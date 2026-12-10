import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))); });
describe('锁释放原子所有权', () => {
  it('陈旧接管已经移走自己的锁时，不删除新持有者的锁', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-lock-aba-'));
    roots.push(root);
    const lock = join(root, 'history.lock');
    const { releaseLock, writeLock, reclaimStaleLock } = await import('../src/adjudication/append');
    const token = await writeLock(lock);
    expect(await reclaimStaleLock(lock, token!)).toBe(true);
    await writeFile(lock, 'next-owner\n', { flag: 'wx' });
    await releaseLock(lock, token!);
    await expect(writeFile(lock, 'sentinel\n', { flag: 'wx' })).rejects.toThrow();
  });
});
