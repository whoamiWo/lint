import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAsync } from '../src/index';

const directories: string[] = [];

async function workspace(config: Record<string, unknown>, files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-skip-hint-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', ...config }));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(root, 'sources', name), content);
  }
  return root;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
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

async function preview(root: string) {
  const output = capture();
  const code = await runAsync(['preview'], output.io, root);
  return { code, stdout: output.stdout(), stderr: output.stderr() };
}

describe('preview 解释未映射（S7.181）', () => {
  it('默认 frontmatter 策略缺字段时，给出原因与两条可执行改法', async () => {
    const root = await workspace({}, { 'cache.md': '# 缓存\n\n- LRU 512\n' });
    const { code, stdout } = await preview(root);

    expect(code).toBe(0);
    expect(stdout).toContain('未映射 1 个来源');
    expect(stdout).toContain('cache.md');
    expect(stdout).toContain('wiki_page');
    expect(stdout).toContain('"strategy": "directory"');
    expect(stdout).toContain('wiki_page: cache');
  });

  it('补上 wiki_page 之后不再出现未映射说明', async () => {
    const root = await workspace({}, { 'cache.md': '---\nwiki_page: cache\n---\n\n# 缓存\n\n- LRU 512\n' });
    const { code, stdout } = await preview(root);

    expect(code).toBe(0);
    expect(stdout).toContain('未映射 0');
    expect(stdout).not.toContain('当前按 frontmatter 取页面 key');
  });

  it('directory 策略下不打印任何未映射解释', async () => {
    const root = await workspace({ pageMapping: { strategy: 'directory' } }, { 'cache.md': '# 缓存\n\n- LRU 512\n' });
    const { stdout } = await preview(root);

    expect(stdout).toContain('未映射 0');
    expect(stdout).not.toContain('当前按 frontmatter 取页面 key');
  });

  it('frontmatter 里 key 不合法时说明规则，而不是只报枚举名', async () => {
    const root = await workspace({}, { 'cache.md': '---\nwiki_page: ../x\n---\n\n# 缓存\n' });
    const { stdout } = await preview(root);

    // 给普通用户看的文案不该出现内部枚举名。
    expect(stdout).not.toContain('invalid_page_key');
    expect(stdout).toContain('页面 key 不合法 1 个');
    expect(stdout).toContain('相对路径形式');
    expect(stdout).toContain('不能含');
    expect(stdout).toContain('cache.md');
  });

  it('被跳过的来源超过 5 个时折叠，不刷屏', async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 7; index += 1) files[`note-${index}.md`] = `# 笔记 ${index}\n`;
    const root = await workspace({}, files);
    const { stdout } = await preview(root);

    expect(stdout).toContain('另有 2 个未列出');
  });
});
