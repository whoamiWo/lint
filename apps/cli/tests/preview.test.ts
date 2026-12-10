import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAsync } from '../src/index';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-preview-cli-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  await writeFile(join(root, 'sources', 'note.md'), '# Note\n\n## 要点\n- 保留人工编辑\n');
  return root;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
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

describe('CLI preview', () => {
  it('JSON 预览只持久化 plan，不写 Markdown、不发网络请求', async () => {
    const root = await workspace();
    const output = capture();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const code = await runAsync(['preview', '--json'], output.io, root);

    expect(code).toBe(0);
    const plan = JSON.parse(output.stdout()) as { pages: Array<{ pageKey: string }>; inputsHash: string };
    expect(plan.pages[0]?.pageKey).toBe('note');
    expect(plan.inputsHash).toMatch(/^[a-f0-9]{64}$/);
    expect(output.stderr()).toBe('');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await readdir(join(root, 'wiki'))).toEqual([]);

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect(await store.listSources()).toEqual([]);
    expect(await store.listPages()).toEqual([]);
    expect(await store.listPlans()).toHaveLength(1);
    await store.close();
    fetchSpy.mockRestore();
  });

  it('--root 可指定工作区，无需切换进程目录', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['preview', '--root', root], output.io, process.cwd());
    expect(code).toBe(0);
    expect(output.stdout()).toContain('扫描 1 个来源');
  });

  it('默认输出面向普通用户的预览摘要，不泄漏 plan/apply 术语', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['preview'], output.io, root);

    expect(code).toBe(0);
    expect(output.stdout()).toContain('扫描 1 个来源');
    expect(output.stdout()).toContain('预计成本：0');
    expect(output.stdout()).not.toMatch(/inputsHash|baselineHash|plan_id/i);
    expect(await readFile(join(root, 'sources', 'note.md'), 'utf8')).toContain('保留人工编辑');
  });
});
