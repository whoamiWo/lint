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
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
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
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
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
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});

describe('打开系统窗口的容错', () => {
  it('explorer.exe 无法启动时回退到 PowerShell，仍然打开目标', async () => {
    // 回归：受限环境里 explorer.exe 起不来（PATH 缺 C:\Windows、被策略拦截等），
    // 以前直接抛错 → 界面只显示「读写文件时出错」，用户无从下手。
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const exec = async (command: string, args: readonly string[]) => {
      calls.push({ command, args });
      if (command === 'explorer.exe') throw Object.assign(new Error('spawn explorer.exe ENOENT'), { code: 'ENOENT' });
    };
    await openExternally('C:/wiki', { platform: 'win32', exec });
    expect(calls.map((call) => call.command)).toEqual([
      'explorer.exe',
      expect.stringMatching(/powershell\.exe$/i),
    ]);
    // 命令与路径必须在同一条 argv 里（PowerShell 会拼接 -Command 后的参数），
    // 且路径被单引号包裹。只断言「args 包含路径」无法防止拼接问题回归。
    expect(calls[1]?.args).toEqual(['-NoProfile', '-Command', "Invoke-Item -LiteralPath 'C:/wiki'"]);
    // 仍然不把路径交给 cmd，避免命令注入。
    expect(calls.some((call) => call.command === 'cmd.exe')).toBe(false);
  });

  it('退出码 1 不触发回退', async () => {
    const calls: string[] = [];
    const exec = async (command: string) => {
      calls.push(command);
      throw Object.assign(new Error('exit 1'), { code: 1 });
    };
    await openExternally('C:/wiki', { platform: 'win32', exec });
    expect(calls).toEqual(['explorer.exe']);
  });

  it('两种方式都失败时保留原始错误', async () => {
    const exec = async (command: string) => {
      throw Object.assign(new Error(`${command} 失败`), { code: 'ENOENT' });
    };
    await expect(openExternally('C:/wiki', { platform: 'win32', exec })).rejects.toThrow('explorer.exe 失败');
  });

  it('explorer 与 Invoke-Item 都失败时仍会用 Shell.Application 兜底，并返回成功', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const exec = async (command: string, args: readonly string[]) => {
      calls.push({ command, args });
      if (calls.length < 3) throw Object.assign(new Error('exit 2'), { code: 2 });
    };
    await openExternally("C:/O'Brien wiki", { platform: 'win32', exec });
    expect(calls).toHaveLength(3);
    expect(calls[2]?.args).toEqual([
      '-NoProfile', '-STA', '-Command',
      "(New-Object -ComObject Shell.Application).Open('C:/O''Brien wiki')",
    ]);
  });

  it('非 Windows 平台不做回退', async () => {
    const calls: string[] = [];
    const exec = async (command: string) => {
      calls.push(command);
      throw Object.assign(new Error('exit 4'), { code: 4 });
    };
    await expect(openExternally('/wiki', { platform: 'darwin', exec })).rejects.toThrow('exit 4');
    expect(calls).toEqual(['open']);
  });

  it('打开失败映射成用户能读懂的 OPEN_FAILED，并带上路径', async () => {
    const { openFailed } = await import('../src/open');
    const { LintWikiError, ERROR_MESSAGES } = await import('@lintwiki/core');
    const error = openFailed(Object.assign(new Error('spawn failed'), { code: 'ENOENT' }), 'C:/wiki');
    expect(error).toBeInstanceOf(LintWikiError);
    if (!(error instanceof LintWikiError)) throw new Error('类型不符');
    expect(error.code).toBe('OPEN_FAILED');
    expect(error.message).toBe(ERROR_MESSAGES.OPEN_FAILED);
    expect(error.details).toEqual({ path: 'C:/wiki' });
  });
});

describe('PowerShell 回退的路径传递', () => {
  it('整条命令作为单个参数传递，含空格的路径不被拆成两个 token', async () => {
    // 回归：-Command 之后的 argv 会被 PowerShell 用空格拼成脚本文本再解析，
    // 所以 'Invoke-Item -LiteralPath C:/my wiki' 里的空格把路径一分为二，
    // 回退在最需要它的时候（受限环境）必然失败。
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const exec = async (command: string, args: readonly string[]) => {
      calls.push({ command, args });
      if (command === 'explorer.exe') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };

    await openExternally('C:/my wiki', { platform: 'win32', exec });

    expect(calls[1]?.command).toMatch(/powershell\.exe$/i);
    expect(calls[1]?.args).toEqual(['-NoProfile', '-Command', "Invoke-Item -LiteralPath 'C:/my wiki'"]);
  });

  it('路径里的单引号被转义成两个单引号，不会闭合字符串注入命令', async () => {
    // 回归：路径含 ' 时直接拼进单引号字符串会提前闭合，
    // 例如 "C:/Bob's; Remove-Item -Recurse C:/x" 会变成可执行脚本。
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const exec = async (command: string, args: readonly string[]) => {
      calls.push({ command, args });
      if (command === 'explorer.exe') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };

    await openExternally("C:/Bob's wiki; calc", { platform: 'win32', exec });

    const script = calls[1]?.args[2] ?? '';
    expect(script).toBe("Invoke-Item -LiteralPath 'C:/Bob''s wiki; calc'");
    // 单引号必须是成对转义，不能出现未转义的闭合引号后接命令。
    expect(script.split("''").length).toBe(2);
  });
});
