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
