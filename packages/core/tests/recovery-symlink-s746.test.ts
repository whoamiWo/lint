import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, symlink, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupTempFiles } from '../src/recovery/temp-files';

describe('恢复清理的链接边界（S7.46）', () => {
  it('wiki 内的目录链接不能把工作区外临时文件删掉', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s746-root-'));
    const outside = await mkdtemp(join(tmpdir(), 'lintwiki-s746-outside-'));
    try {
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(outside, 'note.md.lintwiki-tmp-test'), 'do not delete', 'utf8');
      await symlink(outside, join(root, 'wiki', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
      expect(await cleanupTempFiles(root)).toBe(0);
      expect(await readFile(join(outside, 'note.md.lintwiki-tmp-test'), 'utf8')).toBe('do not delete');
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
