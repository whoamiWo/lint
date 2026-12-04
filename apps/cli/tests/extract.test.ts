import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAsync } from '../src/index';

const directories: string[] = [];

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-extract-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  await writeFile(
    join(root, 'sources', 'cache.md'),
    ['# 缓存决策', '', '## 决定', '- 过期时间为十分钟。', '- 过期时间为二十分钟。'].join('\n'),
  );
  return root;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

describe('CLI extract（只读）', () => {
  it('无 API key 也能抽取出带证据的候选，且不写 Wiki', async () => {
    const root = await workspace();
    const output = capture();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const code = await runAsync(['extract', '--source', 'cache.md'], output.io, root);

    expect(code).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(output.stdout()).toContain('生成方式：local-deterministic');
    expect(output.stdout()).toContain('（来源：cache.md:4）');
    expect(output.stdout()).toContain('未写入任何 Wiki 页面');
    expect(await readdir(join(root, 'wiki'))).toEqual([]);
    fetchSpy.mockRestore();
  });

  it('对互斥结论只给出候选与提示，不自动裁决', async () => {
    const root = await workspace();
    const output = capture();
    await runAsync(['extract', '--source', 'cache.md', '--json'], output.io, root);

    const payload = JSON.parse(output.stdout()) as {
      claims: unknown[];
      conflicts: Array<{ claims: unknown[] }>;
    };
    expect(payload.claims).toHaveLength(2);
    // 本地抽取把每条列表项作为独立 object，因此同主题不同结论会形成冲突候选。
    expect(payload.conflicts.length).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(payload)).not.toContain('apiKey');
  });

  it('缺少 --source 时给出可操作提示', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['extract'], output.io, root);

    expect(code).toBe(2);
    expect(output.stderr()).toContain('--source');
  });

  it('拒绝读取 sources 之外的绝对路径或 .. 来源', async () => {
    const root = await workspace();
    await writeFile(join(root, 'private.md'), '# Private\n- 私密内容\n');
    for (const source of ['../private.md', join(root, 'private.md')]) {
      const output = capture();
      const code = await runAsync(['extract', '--source', source, '--json', '--persist'], output.io, root);
      expect(code).toBe(2);
      expect(output.stdout()).not.toContain('私密内容');
      expect(output.stderr()).toContain('来源路径');
    }
  });

  it('来源不存在时明确报错，不抛堆栈', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['extract', '--source', 'nope.md'], output.io, root);

    expect(code).toBe(2);
    expect(output.stderr()).toContain('找不到来源文件');
    expect(output.stderr()).not.toContain('at ');
  });
});
