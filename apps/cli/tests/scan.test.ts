import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAsync } from '../src/index';

const directories: string[] = [];

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-cli-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  await writeFile(join(root, 'sources', 'note.md'), ['# 备注', '', '## 要点', '- 第一条'].join('\n'));
  return root;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

function capture() {
  let stdout = '';
  let stderr = '';
  return { io: { out: (t: string) => (stdout += t), err: (t: string) => (stderr += t) }, stdout: () => stdout, stderr: () => stderr };
}

describe('CLI scan', () => {
  it('建立索引但不写入 Wiki', async () => {
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['scan'], output.io, cwd);

    expect(code).toBe(0);
    expect(output.stdout()).toContain('已扫描 1 个文件');
    expect(await readdir(join(cwd, 'wiki'))).toEqual([]);
  });

  it('缺少配置时给出人类可读提示并返回 2', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-cli-empty-'));
    directories.push(root);
    const output = capture();
    const code = await runAsync(['scan'], output.io, root);

    expect(code).toBe(2);
    expect(output.stderr()).toContain('未找到配置文件');
    expect(output.stderr()).not.toContain('undefined');
  });

  it('配置非法时返回配置错误码提示', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-cli-bad-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: '', wiki: 'wiki' }));
    const output = capture();
    const code = await runAsync(['scan'], output.io, root);

    expect(code).toBe(2);
    expect(output.stderr()).toContain('配置有误');
  });
});
