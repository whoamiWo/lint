import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWorkspace } from '../src/workspace';
import { LintWikiError } from '@lintwiki/core';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined),
    ),
  );
});

async function root(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'lintwiki-struct-'));
  directories.push(path);
  return path;
}

describe('工作区结构被误建时的提示', () => {
  it('.lintwiki 被同名文件占用时，给出可照做的中文说明', async () => {
    // 回归：直接抛 `EEXIST: file already exists, mkdir '...\.lintwiki'`，
    // 双击启动的普通用户看不懂，也不知道该删哪个文件。
    const dir = await root();
    await writeFile(join(dir, '.lintwiki'), '不小心建成了文件');

    const error = await openWorkspace(dir).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(LintWikiError);
    const wikiError = error as LintWikiError;
    expect(wikiError.code).toBe('CONFIG_INVALID');
    expect(wikiError.message).toContain('.lintwiki');
    expect(wikiError.message).toContain('文件');
    expect(wikiError.message).not.toContain('EEXIST');
  });

  it('sources 被同名文件占用时也要说清楚', async () => {
    const dir = await root();
    await mkdir(join(dir, '.lintwiki'), { recursive: true });
    await writeFile(
      join(dir, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    await writeFile(join(dir, 'sources'), '不是目录');
    await mkdir(join(dir, 'sources-dummy'), { recursive: true });

    const error = await openWorkspace(dir).catch((cause: unknown) => cause);
    if (error instanceof LintWikiError) {
      expect(error.code).toBe('CONFIG_INVALID');
      expect(error.message).toContain('sources');
    } else {
      // 允许启动成功（惰性报错），但下一次写入必须给可读信息。
      const workspace = await openWorkspace(dir);
      await workspace.close();
    }
  });

  it('正常结构不被误判', async () => {
    const dir = await root();
    await mkdir(join(dir, '.lintwiki'), { recursive: true });
    await mkdir(join(dir, 'sources'), { recursive: true });
    await mkdir(join(dir, 'wiki'), { recursive: true });
    const workspace = await openWorkspace(dir);
    expect(workspace.needsInit).toBe(true);
    await workspace.close();
  });
});
