import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

async function setup(files: Record<string, string>, strategy: 'directory' | 'frontmatter' = 'directory') {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-collision-'));
  directories.push(root);
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(root, 'sources', name), content);
  }
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy } });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('pageKey 碰撞告警（S7.44）', () => {
  it('directory 策略下两个不同来源映射到同一 pageKey 时给出告警', async () => {
    // 大小写敏感文件系统上 A.md 与 a.md 是两个文件；Windows 下用长名截断碰撞代替。
    // 超过 MAX_SEGMENT_LENGTH(80)：第 81 个字符不同，截断后 key 相同。
    const long = 'x'.repeat(80);
    const { root, config, store } = await setup({
      [`${long}a.md`]: '---\nwiki_page: ignored\n---\n# 甲\n\n- 甲\n',
      [`${long}b.md`]: '---\nwiki_page: ignored\n---\n# 乙\n\n- 乙\n',
    });
    const plan = await buildPlan({ config, store, baseDir: root });
    expect(plan.warnings.some((warning) => warning.includes('pageKey') || warning.includes('截断') || warning.includes('碰撞'))).toBe(true);
    await store.close();
  });

  it('frontmatter 策略下显式同页合并是设计行为，不告警', async () => {
    const { root, config, store } = await setup({
      'a.md': '---\nwiki_page: topics/shared\n---\n# 甲\n\n- 甲\n',
      'b.md': '---\nwiki_page: topics/shared\n---\n# 乙\n\n- 乙\n',
    }, 'frontmatter');
    const plan = await buildPlan({ config, store, baseDir: root });
    expect(plan.warnings.some((warning) => warning.includes('碰撞'))).toBe(false);
    await store.close();
  });
});
