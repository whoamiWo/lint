import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCommandFor, resolveOpenTarget } from '../src/open';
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
    expect(openCommandFor('C:/work', 'win32')).toEqual({ command: 'cmd.exe', args: ['/c', 'start', '', 'C:/work'] });
    expect(openCommandFor('/work', 'darwin')).toEqual({ command: 'open', args: ['/work'] });
    expect(openCommandFor('/work', 'linux')).toEqual({ command: 'xdg-open', args: ['/work'] });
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
