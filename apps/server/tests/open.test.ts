import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCommandFor, openExternally, resolveOpenTarget } from '../src/open';
import { openWorkspace } from '../src/workspace';

describe('安全外部打开', () => {
  it('只解析 wiki/sources/page 白名单目标', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-open-'));
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await mkdir(join(root, 'sources'), { recursive: true });
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
      await writeFile(join(root, 'wiki', 'a.md'), '# A');
      const workspace = await openWorkspace(root);

      expect(resolveOpenTarget(workspace, 'wiki').ok).toBe(true);
      expect(resolveOpenTarget(workspace, 'sources').ok).toBe(true);
      expect(resolveOpenTarget(workspace, 'page', 'a').ok).toBe(true);
      expect(resolveOpenTarget(workspace, 'page', '../outside').ok).toBe(false);
      expect(resolveOpenTarget(workspace, 'page', 'missing').ok).toBe(false);
      await workspace.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('按平台返回固定命令，不接受任意 shell', () => {
    // Windows 不经 cmd.exe：cmd 会把路径里的 & | % 当命令分隔符或变量展开。
    expect(openCommandFor('C:/work', 'win32')).toEqual({ command: 'explorer.exe', args: ['C:/work'] });
    expect(openCommandFor('/work', 'darwin')).toEqual({ command: 'open', args: ['/work'] });
    expect(openCommandFor('/work', 'linux')).toEqual({ command: 'xdg-open', args: ['/work'] });
  });

  it('Windows 打开不把路径交给任何 shell 解析', () => {
    const command = openCommandFor('C:/wiki/a&calc|b%PATH%.md', 'win32');
    expect(command.command).toBe('explorer.exe');
    expect(command.args).toEqual(['C:/wiki/a&calc|b%PATH%.md']);
    expect(command.command).not.toBe('cmd.exe');
  });

  it('explorer.exe 成功也返回退出码 1，视为成功', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const exec = async (command: string, args: readonly string[]) => {
      calls.push({ command, args });
      throw Object.assign(new Error('exit 1'), { code: 1 });
    };
    await openExternally('C:/wiki/a.md', { platform: 'win32', exec });
    expect(calls).toEqual([{ command: 'explorer.exe', args: ['C:/wiki/a.md'] }]);
  });

  it('其他退出码仍然视为失败', async () => {
    const exec = async () => {
      throw Object.assign(new Error('exit 3'), { code: 3 });
    };
    await expect(openExternally('C:/wiki/a.md', { platform: 'win32', exec })).rejects.toThrow('exit 3');
  });

  it('非 Windows 平台的退出码 1 不吞掉', async () => {
    const exec = async () => {
      throw Object.assign(new Error('exit 1'), { code: 1 });
    };
    await expect(openExternally('/wiki/a.md', { platform: 'linux', exec })).rejects.toThrow('exit 1');
  });
});

describe('open 安全边界', () => {
  it('sources 目标解析到工作区内的 sources 目录', async () => {
    const { resolveOpenTarget } = await import('../src/open');
    const { openWorkspace } = await import('../src/workspace');
    const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');

    const root = await mkdtemp(join(tmpdir(), 'lintwiki-open-'));
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await mkdir(join(root, 'sources'), { recursive: true });
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
      const workspace = await openWorkspace(root);
      try {
        const result = resolveOpenTarget(workspace, 'sources');
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.path.endsWith('sources')).toBe(true);
      } finally {
        await workspace.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('拒绝跳出工作区的页面标识', async () => {
    const { resolveOpenTarget } = await import('../src/open');
    const { openWorkspace } = await import('../src/workspace');
    const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');

    const root = await mkdtemp(join(tmpdir(), 'lintwiki-open-escape-'));
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
      const workspace = await openWorkspace(root);
      try {
        expect(resolveOpenTarget(workspace, 'page', '../../etc/passwd').ok).toBe(false);
        expect(resolveOpenTarget(workspace, 'page', '/absolute/path').ok).toBe(false);
        expect(resolveOpenTarget(workspace, 'page', '').ok).toBe(false);
      } finally {
        await workspace.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
