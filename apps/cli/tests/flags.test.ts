import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { run, runAsync } from '../src/index';

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

const directories: string[] = [];
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-flags-'));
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
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

describe('CLI 取值标志校验', () => {
  it('--root 缺少取值时明确失败，而不是静默落到当前目录', async () => {
    // 这是写操作防误伤的关键：apply 落错工作区会覆盖用户文件。
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['apply', '--root'], output.io, cwd);
    expect(code).toBe(2);
    expect(output.stderr()).toContain('--root');
    expect(output.stderr()).toContain('缺少取值');
    // 不应在任何地方创建或修改 Wiki。
    expect(existsSync(join(cwd, 'wiki'))).toBe(true);
  });

  it('--root 后面跟着其他标志同样视为缺少取值', async () => {
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['preview', '--root', '--json'], output.io, cwd);
    expect(code).toBe(2);
    expect(output.stderr()).toContain('--root');
  });

  it('--root=<dir> 形式继续可用', async () => {
    const root = await workspace();
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['preview', '--json', `--root=${root}`], output.io, cwd);
    expect(code).toBe(0);
    const plan = JSON.parse(output.stdout()) as { id?: string };
    expect(plan.id).toBeTruthy();
  });

  it('--root <dir> 形式继续可用', async () => {
    const root = await workspace();
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['preview', '--json', '--root', root], output.io, cwd);
    expect(code).toBe(0);
  });

  it('apply --plan 缺少取值时明确失败，而不是静默应用最近计划', async () => {
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['apply', '--plan'], output.io, cwd);
    expect(code).toBe(2);
    expect(output.stderr()).toContain('--plan');
  });

  it('doctor --run 缺少取值时明确失败', async () => {
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['doctor', '--run'], output.io, cwd);
    expect(code).toBe(2);
    expect(output.stderr()).toContain('--run');
  });

  it('serve --port 非数字或越界时明确失败', async () => {
    const cwd = await workspace();
    for (const bad of ['abc', '70000', '0', '-1']) {
      const output = capture();
      const code = await runAsync(['serve', '--port', bad, '--no-open'], output.io, cwd);
      expect(code, `--port ${bad}`).toBe(2);
      expect(output.stderr()).toContain('端口');
    }
  });

  it('search 的 --root 形式也受校验', async () => {
    const cwd = await workspace();
    const output = capture();
    const code = await runAsync(['search', '缓存', '--root'], output.io, cwd);
    expect(code).toBe(2);
    expect(output.stderr()).toContain('--root');
  });

  it('--help 与未知命令不受影响', () => {
    const help = capture();
    expect(run(['--help'], help.io)).toBe(0);
    const unknown = capture();
    expect(run(['no-such'], unknown.io)).toBe(2);
  });
});
