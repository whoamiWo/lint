import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runSelfCheck, runServeCommand } from '../src/commands/serve';

const directories: string[] = [];

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-serve-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  return root;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

function capture() {
  let text = '';
  return { out: (value: string) => (text += value), text: () => text };
}

describe('serve 命令', () => {
  it('--self-check 检查工作区与 SQLite，不启动长驻服务', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runSelfCheck({ cwd: root, out: output.out });

    expect(code).toBe(0);
    expect(output.text()).toContain('SQLite：正常');
    expect(output.text()).toContain('自检通过');
  });

  it('--no-open 不调用浏览器', async () => {
    const root = await workspace();
    const output = capture();
    const openBrowser = vi.fn(async () => undefined);

    let close: (() => Promise<void>) | undefined;
    const result = await runServeCommand({
      cwd: root,
      port: 0,
      out: output.out,
      noOpen: true,
      openBrowser,
      installSignalHandlers: false,
      onReady: (instance) => { close = instance.close; },
    });
    await close?.();

    expect(result).toBe(0);
    expect(openBrowser).not.toHaveBeenCalled();
    expect(output.text()).toContain('LintWiki 已启动');
    expect(output.text()).toContain('token=');
  });

  it('默认启动会尝试打开一次浏览器，失败不终止', async () => {
    const root = await workspace();
    const output = capture();
    const openBrowser = vi.fn(async () => {
      throw new Error('no browser');
    });

    let close: (() => Promise<void>) | undefined;
    const result = await runServeCommand({
      cwd: root,
      port: 0,
      out: output.out,
      openBrowser,
      installSignalHandlers: false,
      onReady: (instance) => { close = instance.close; },
    });
    await close?.();

    expect(result).toBe(0);
    expect(openBrowser).toHaveBeenCalledTimes(1);
    expect((openBrowser.mock.calls as unknown as string[][])[0]?.[0]).toContain('?token=');
    expect(output.text()).toContain('请复制上面的地址访问');
  });
});

describe('端口被占用时的提示', () => {
  it('给出中文说明与下一步，而不是把 EADDRINUSE 原文抛给用户', async () => {
    // 回归：双击 LintWiki.cmd 时如果已有一个实例在跑（或 7420 被别的程序占用），
    // 窗口里只会显示 `listen EADDRINUSE: address already in use 127.0.0.1:7420`，
    // 普通用户无法判断该做什么。
    const root = await workspace();

    // 先起一个实例占住端口，再用同一端口起第二个。
    let close: (() => Promise<void>) | undefined;
    let port = 0;
    await runServeCommand({
      cwd: root,
      port: 0,
      out: () => undefined,
      noOpen: true,
      installSignalHandlers: false,
      onReady: async (instance) => {
        close = instance.close;
        port = Number(new URL(instance.url).port);
      },
    });

    const second = capture();
    const code = await runServeCommand({
      cwd: root,
      port,
      out: second.out,
      noOpen: true,
      installSignalHandlers: false,
      onReady: () => undefined,
    });

    expect(code).toBe(2);
    expect(second.text()).toContain('端口');
    expect(second.text()).toContain(String(port));
    expect(second.text()).toContain('--port');
    expect(second.text()).not.toContain('EADDRINUSE');
    await close?.();
  }, 30_000);
});

describe('openBrowser 浏览器启动回退', () => {
  it('Windows 优先 rundll32 FileProtocolHandler 且保留带 token 的完整 URL', async () => {
    const { browserOpenAttempts } = await import('../src/commands/serve');
    const url = 'http://127.0.0.1:7420/?token=abc&x=1';
    const attempts = browserOpenAttempts(url, 'win32');
    expect(attempts[0]).toEqual({ command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] });
    expect(attempts.map((a) => a.command)).toEqual(['rundll32.exe', 'explorer.exe', 'cmd.exe']);
  });
});
