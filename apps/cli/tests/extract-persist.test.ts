import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runExtractCommand } from '../src/commands/extract';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)));
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-extract-persist-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条要点\n');
  return root;
}

function capture() {
  let stdout = '';
  let stderr = '';
  return { io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) }, stdout: () => stdout, stderr: () => stderr };
}

describe('extract persist', () => {
  it('persist 只写候选索引，不修改 Markdown/Wiki', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runExtractCommand({ cwd: root, source: 'a.md', persist: true, out: output.io.out, err: output.io.err });

    expect(code).toBe(0);
    expect(output.stdout()).toContain('已持久化');
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect(await store.listClaims('a')).toHaveLength(1);
    expect((await store.listProvenance('a')).find((item) => item.blockKey === 'claims')?.provider).toBe('local-deterministic');
    await store.close();
  });

  it('重复 persist 不产生重复 Claim', async () => {
    const root = await workspace();
    const first = capture();
    const second = capture();
    await runExtractCommand({ cwd: root, source: 'a.md', persist: true, out: first.io.out, err: first.io.err });
    await runExtractCommand({ cwd: root, source: 'a.md', persist: true, out: second.io.out, err: second.io.err });

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect(await store.listClaims('a')).toHaveLength(1);
    await store.close();
  });
});

describe('extract persist 的 pageKey 归属', () => {
  it('frontmatter 映射的页面 key 决定候选归属，而不是来源路径', async () => {
    // 回归：persist 曾把 pageKey 写死为源文件路径，导致候选挂到
    // 不存在的页面（topics/cache vs note），页面详情与冲突检测都看不到它们。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-extract-map-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
    await writeFile(
      join(root, 'sources', 'note.md'),
      '---\nwiki_page: topics/cache\n---\n# 缓存\n\n## 要点\n- 使用 Redis 缓存。\n',
    );

    const output = capture();
    const code = await runExtractCommand({ cwd: root, source: 'note.md', persist: true, out: output.io.out, err: output.io.err });
    expect(code).toBe(0);

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const mapped = await store.listClaims('topics/cache');
    expect(mapped).toHaveLength(1);
    expect(mapped[0]?.sourcePath).toBe('note.md');
    expect(await store.listClaims('note')).toEqual([]);
    await store.close();
  });
});

describe('extract persist 的证据核对', () => {
  it('条目含强调标记时，标注的真实行号仍被采信', async () => {
    // 回归：抽取会去掉 ** 等标记，核对却拿原文逐字比对，
    // 于是「- 使用 **Redis** 缓存。」这类条目被当成引用不存在而丢弃，
    // persist 后候选列表是空的。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-extract-emphasis-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }));
    await writeFile(join(root, 'sources', 'cache.md'), '# 缓存\n\n## 要点\n- 使用 **Redis** 缓存。\n');

    const output = capture();
    const code = await runExtractCommand({ cwd: root, source: 'cache.md', persist: true, out: output.io.out, err: output.io.err });
    expect(code).toBe(0);
    expect(output.stdout()).toContain('候选结论 1 条，证据不足被丢弃 0 条');

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect((await store.listClaims('cache')).map((claim) => claim.text)).toEqual(['使用 Redis 缓存。']);
    await store.close();
  });
});
