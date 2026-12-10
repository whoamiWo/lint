import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runAsync } from '../src/index';

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

async function workspaceWithConfig(config: string): Promise<{ root: string; configPath: string }> {
  const root = await mkdtemp(join(tmpdir(), 'lw179-'));
  const configPath = join(root, '.lintwiki', 'config.json');
  await mkdir(dirname(configPath), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(configPath, config);
  return { root, configPath };
}

const BROKEN_FIELD = JSON.stringify({ sources: 'sources', wiki: 'wiki', providers: { default: 'openai' } });

describe('配置出错时指出配置文件（S7.179）', () => {
  it('preview 失败时给出提示行与配置文件绝对路径', async () => {
    const { root, configPath } = await workspaceWithConfig(BROKEN_FIELD);
    const output = capture();
    expect(await runAsync(['preview', '--root', root], output.io)).toBe(2);

    const stderr = output.stderr();
    expect(stderr).toContain('providers.model');
    expect(stderr).toContain('提示：请打开配置文件');
    expect(stderr).toContain(`配置文件：${configPath}`);
    expect(stderr).not.toContain('undefined');
  });

  it('serve 失败时与 preview 给出同样的提示（双击启动走的是这条路径）', async () => {
    const { root, configPath } = await workspaceWithConfig(BROKEN_FIELD);
    const output = capture();
    expect(await runAsync(['serve', '--root', root, '--no-open'], output.io)).toBe(2);

    const stderr = output.stderr();
    expect(stderr).toContain('提示：请打开配置文件');
    expect(stderr).toContain(`配置文件：${configPath}`);
  });

  it('JSON 截断时同样给出路径，便于用户直接打开改', async () => {
    const { root, configPath } = await workspaceWithConfig('{"sources":"sources",');
    const output = capture();
    expect(await runAsync(['preview', '--root', root], output.io)).toBe(2);

    const stderr = output.stderr();
    expect(stderr).toContain('不是合法的 JSON');
    expect(stderr).toContain(`配置文件：${configPath}`);
  });

  it('配置正常时不打印配置文件行，避免无谓噪声', async () => {
    const { root } = await workspaceWithConfig(
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    const output = capture();
    expect(await runAsync(['preview', '--json', '--root', root], output.io)).toBe(0);
    expect(output.stderr()).not.toContain('配置文件：');
  });
});
