import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { applySlice } from '../src/slice/apply';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('applySlice 多来源映射同一页面', () => {
  it('两个来源合并进同一页面，谁也不覆盖谁', async () => {
    // 回归：applySlice 逐来源顺序处理，后一个来源基于自己写的内容整页覆盖，
    // 前一个来源的条目静默丢失；且二次运行显示「无变更」，丢失不可发现。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-slice-multi-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
    await writeFile(
      join(root, 'sources', 'a.md'),
      '---\nwiki_page: topics/cache\n---\n# A\n\n## 要点\n- 来自 A 的要点。\n',
    );
    await writeFile(
      join(root, 'sources', 'b.md'),
      '---\nwiki_page: topics/cache\n---\n# B\n\n## 要点\n- 来自 B 的要点。\n',
    );

    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await applySlice({ config, store, mode: 'apply', baseDir: root });

    const text = await readFile(join(root, 'wiki', 'topics', 'cache.md'), 'utf8');
    expect(text).toContain('来自 A 的要点');
    expect(text).toContain('来自 B 的要点');
    await store.close();
  });
});
