import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractEntries } from '@lintwiki/core/synth/local-deterministic';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('一级标题下的列表项', () => {
  it('只有一级标题的笔记也能抽到要点（否则整页为空）', () => {
    const raw = [
      '---',
      'wiki_page: topics/plan',
      '---',
      '# 笔记',
      '',
      '- 今天决定先做登录修复，再做性能优化',
      '- 参考 https://example.com/a',
    ].join('\n');
    const result = extractEntries({ relativePath: 'notes.md', raw });
    expect(result.title).toBe('笔记');
    expect(result.entries).toEqual([
      { text: '今天决定先做登录修复，再做性能优化', line: 6 },
      { text: '参考 https://example.com/a', line: 7 },
    ]);
  });

  it('允许一级和二级 ATX 标题缩进零至三个空格，但不把缩进代码当标题', () => {
    const h1 = extractEntries({ relativePath: 'a.md', raw: '  # 标题\n- 条目\n' });
    expect(h1.title).toBe('标题');
    expect(h1.entries).toEqual([{ text: '条目', line: 2 }]);

    const h2 = extractEntries({ relativePath: 'a.md', raw: '   ## 要点\n- 条目\n' });
    expect(h2.entries).toEqual([{ text: '条目', line: 2 }]);

    const code = extractEntries({ relativePath: 'a.md', raw: '\n    # 代码标题\n    - 代码条目\n' });
    expect(code.title).toBe('a');
    expect(code.entries).toEqual([]);
  });

  it('标题之前的列表仍是前言，不抽取', () => {
    const raw = ['- 前言条目', '# 标题', '- 正文条目'].join('\n');
    expect(extractEntries({ relativePath: 'a.md', raw }).entries).toEqual([{ text: '正文条目', line: 3 }]);
  });

  it('首次导入只有一级标题的来源时，生成页面的 entries 区块非空', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-h1-'));
    directories.push(root);
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(
      join(root, 'sources', 'notes.md'),
      '---\nwiki_page: topics/plan\n---\n# 笔记\n\n- 甲\n- 乙\n',
    );
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config, store, baseDir: root });
    const page = plan.pages[0];
    expect(page?.nextPageText).toContain('甲');
    expect(page?.nextPageText).toContain('乙');
    // 之前的缺陷：entries 区块渲染为空，只有区块标记。
    const entriesBlock = page?.blocks.find((block) => block.blockKey === 'entries');
    expect(entriesBlock?.diff.added).toBeGreaterThan(0);
    await store.close();
  });
});
