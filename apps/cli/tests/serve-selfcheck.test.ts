import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runSelfCheck } from '../src/commands/serve';

const directories: string[] = [];

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-selfcheck-'));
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

async function webRoot(root: string, indexHtml?: string): Promise<string> {
  const dir = join(root, 'web');
  await mkdir(dir, { recursive: true });
  if (indexHtml !== undefined) await writeFile(join(dir, 'index.html'), indexHtml, 'utf8');
  return dir;
}

function capture() {
  let text = '';
  return { out: (value: string) => (text += value), text: () => text };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

describe('便携包首次启动自检', () => {
  it('Node、工作区、SQLite、Web 资源全部正常时通过', async () => {
    const root = await workspace();
    const dir = await webRoot(root, '<!doctype html><div id="root"></div>');
    const output = capture();

    const code = await runSelfCheck({ cwd: root, out: output.out, webRoot: dir });

    expect(code).toBe(0);
    expect(output.text()).toContain('Node 运行时：v');
    expect(output.text()).toContain('工作区可写：正常');
    expect(output.text()).toContain('SQLite：正常');
    expect(output.text()).toContain('Web 资源：正常');
    expect(output.text()).toContain('自检通过');
  });

  it('显式 Web 目录缺失时失败并给出重解压提示', async () => {
    const root = await workspace();
    const output = capture();

    const code = await runSelfCheck({ cwd: root, out: output.out, webRoot: join(root, 'missing-web') });

    expect(code).toBe(1);
    expect(output.text()).toContain('Web 资源：未找到');
    expect(output.text()).toContain('重新解压完整发布包');
    expect(output.text()).toContain('自检未通过');
    expect(output.text()).not.toContain('自检通过。');
  });

  it('index.html 缺少 React 挂载点时判为失败（避免白屏假通过）', async () => {
    const root = await workspace();
    const dir = await webRoot(root, '<!doctype html><html><body>空白页</body></html>');
    const output = capture();

    const code = await runSelfCheck({ cwd: root, out: output.out, webRoot: dir });

    expect(code).toBe(1);
    expect(output.text()).toContain('缺少有效的 index.html');
    expect(output.text()).toContain('自检未通过：Web 资源');
  });

  it('Web 目录存在但没有 index.html 也判为失败', async () => {
    const root = await workspace();
    const dir = await webRoot(root);
    const output = capture();

    const code = await runSelfCheck({ cwd: root, out: output.out, webRoot: dir });

    expect(code).toBe(1);
    expect(output.text()).toContain('缺少有效的 index.html');
  });
});
