import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanMarkdown } from '@lintwiki/core/markdown/scan';

const temporaryDirectories: string[] = [];

async function tempDir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-scan-'));
  temporaryDirectories.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

describe('Markdown 扫描', () => {
  it('递归扫描 md、规范化相对路径、计算 SHA-256 与大小', async () => {
    const root = await tempDir();
    await mkdir(join(root, 'nested'), { recursive: true });
    const content = '# 标题\n';
    await writeFile(join(root, 'nested', 'a.md'), content);
    await writeFile(join(root, 'skip.txt'), 'text');
    await writeFile(join(root, 'UPPER.MD'), 'upper');

    const result = await scanMarkdown(root);
    expect(result).toHaveLength(2);
    expect(result.map((item) => item.path)).toEqual(['UPPER.MD', 'nested/a.md']);
    expect(result.find((item) => item.path === 'nested/a.md')?.size).toBe(Buffer.byteLength(content));
    expect(result.find((item) => item.path === 'nested/a.md')?.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('忽略规则按相对路径匹配，目录排除后不遍历其内容', async () => {
    const root = await tempDir();
    await mkdir(join(root, 'private', 'nested'), { recursive: true });
    await mkdir(join(root, 'public'), { recursive: true });
    await writeFile(join(root, 'private', 'nested', 'secret.md'), 'secret');
    await writeFile(join(root, 'public', 'note.md'), 'public');
    await writeFile(join(root, 'ignore-me.md'), 'ignored');

    const result = await scanMarkdown(root, { ignore: ['private/**', 'ignore-me.md'] });
    expect(result.map((item) => item.path)).toEqual(['public/note.md']);
  });

  it('拒绝指向来源目录之外的 Markdown 符号链接', async () => {
    const root = await tempDir();
    const outside = await tempDir();
    await writeFile(join(outside, 'secret.md'), 'secret');
    await symlink(join(outside, 'secret.md'), join(root, 'linked.md'));

    await expect(scanMarkdown(root)).rejects.toThrow(/符号链接|越界|来源目录/);
  });

  it('允许指向来源目录之内的 Markdown 符号链接', async () => {
    const root = await tempDir();
    await writeFile(join(root, 'inside.md'), 'inside');
    await symlink(join(root, 'inside.md'), join(root, 'linked.md'));

    await expect(scanMarkdown(root)).resolves.toHaveLength(2);
  });

  it('拒绝指向来源目录之外的目录符号链接', async () => {
    const root = await tempDir();
    const outside = await tempDir();
    await writeFile(join(outside, 'secret.md'), 'secret');
    await symlink(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');

    await expect(scanMarkdown(root)).rejects.toThrow(/符号链接|越界|来源目录/);
  });

  it('同一内容重复扫描得到相同哈希与排序', async () => {
    const root = await tempDir();
    await writeFile(join(root, 'b.md'), 'B');
    await writeFile(join(root, 'a.md'), 'A');
    const first = await scanMarkdown(root);
    const second = await scanMarkdown(root);
    expect(second.map(({ path, contentHash }) => ({ path, contentHash }))).toEqual(
      first.map(({ path, contentHash }) => ({ path, contentHash })),
    );
  });
});
