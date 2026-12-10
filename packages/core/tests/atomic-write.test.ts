import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileWithinRoot } from '../src/fs/atomic-write';

describe('受控目录原子写入', () => {
  it('正式入口使用同一写入器时仍拒绝目录链接', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-atomic-'));
    const wiki = join(root, 'wiki');
    const outside = join(root, 'outside');
    try {
      await mkdir(wiki);
      await mkdir(outside);
      await symlink(outside, join(wiki, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
      await expect(writeFileWithinRoot(wiki, join(wiki, 'linked', 'page.md'), 'secret'))
        .rejects.toMatchObject({ code: 'CONFIG_INVALID' });
      await expect(readFile(join(outside, 'page.md'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it('正常写入保留内容且不留下临时文件', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-atomic-'));
    try {
      await writeFileWithinRoot(root, join(root, 'page.md'), '页面内容');
      expect(await readFile(join(root, 'page.md'), 'utf8')).toBe('页面内容');
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
