import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function setup(count: number, extra: Record<string, unknown> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-limits-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  const raw = { sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' }, ...extra };
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify(raw));
  let md = '# 大量条目\n\n## 要点\n';
  for (let index = 1; index <= count; index += 1) md += `- 第 ${index} 条。\n`;
  await writeFile(join(root, 'sources', 'many.md'), md);
  const config = parseConfig(raw);
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('条目上限可配置', () => {
  it('默认上限触发截断，提醒里说明上限与怎么调', () => {
    // 回归：上限写死 50 条，提醒只有「已截断」，
    // 用户不知道丢了多少、也不知道能不能调 —— 只能手动拆文件。
    return setup(60).then(async ({ root, config, store }) => {
      try {
        const plan = await buildPlan({ config, store, baseDir: root });
        const warning = plan.warnings.find((item) => item.includes('上限'));
        expect(warning).toBeDefined();
        expect(warning).toContain('50');
        expect(warning).toContain('maxEntriesPerSource');
      } finally {
        await store.close();
      }
    });
  });

  it('在 config 里调大上限后，全部条目都导入', async () => {
    const { root, config, store } = await setup(60, {
      extraction: { maxEntriesPerSource: 200 },
    });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      expect(plan.warnings.some((item) => item.includes('上限'))).toBe(false);
      const page = plan.pages[0];
      expect(page?.claims).toHaveLength(60);
    } finally {
      await store.close();
    }
  });

  it('调小上限也会生效', async () => {
    const { root, config, store } = await setup(10, { extraction: { maxEntriesPerSource: 3 } });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      expect(plan.pages[0]?.claims).toHaveLength(3);
      expect(plan.warnings.some((item) => item.includes('上限'))).toBe(true);
    } finally {
      await store.close();
    }
  });

  it('未配置时使用默认值，旧配置文件不受影响', () => {
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    expect(config.extraction.maxEntriesPerSource).toBe(50);
    expect(config.extraction.maxEntryLength).toBe(400);
  });
});
