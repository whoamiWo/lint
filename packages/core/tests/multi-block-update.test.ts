import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { parseBlocks } from '../src/markdown/block';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
// Windows 上 SQLite 的 -wal/-shm 在 close 后可能被系统短暂占用，
// 删除临时目录偶发超过默认 10s hookTimeout。
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => undefined),
    ),
  );
}, 30_000);

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-multiblock-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }));
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('多区块同时更新', () => {
  it('summary 与 entries 都变化时，页面文本不被写坏', async () => {
    // 回归：增量拼接用原始 pageText 的偏移量逐块切片。
    // 第一个块（summary）长度变化后，第二个块（entries）按旧偏移取切片，
    // 导致内容丢首字符、结束标记丢前缀 —— 页面被静默写坏。
    const { root, config, store } = await setup();
    await writeFile(join(root, 'sources', 'deploy.md'), '# 部署\n\n## 要点\n- 每晚两点重启服务。\n');

    const first = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: first.id, baseDir: root });

    await writeFile(join(root, 'sources', 'deploy.md'), '# 部署\n\n## 要点\n- 每晚两点重启服务。\n- 详见 [[手册]]。\n');
    const second = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: second.id, baseDir: root });

    const text = await readFile(join(root, 'wiki', 'deploy.md'), 'utf8');
    const parsed = parseBlocks(text);

    expect(parsed.errors).toEqual([]);
    const entries = parsed.blocks.find((block) => block.key === 'entries');
    expect(entries).toBeDefined();
    const entriesText = text.slice(entries!.contentStart, entries!.contentEnd);
    expect(entriesText).toContain('- 每晚两点重启服务。（来源：`deploy.md:4`）');
    expect(entriesText).toContain('- 详见 [[手册]]。（来源：`deploy.md:5`）');
    // 标记必须完整成对。
    expect(text).toContain('<!-- wiki:auto:start key=entries -->');
    expect(text).toContain('<!-- wiki:auto:end key=entries -->');
    expect(text).toContain('<!-- wiki:auto:end key=summary -->');
    await store.close();
  }, 30_000);

  it('先短后长的更新不产生偏移漂移', async () => {
    // 第一次 1 条（短），第二次 3 条（长）—— 反向覆盖。
    const { root, config, store } = await setup();
    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一。\n');
    const first = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: first.id, baseDir: root });

    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一。\n- 二。\n- 三。\n');
    const second = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: second.id, baseDir: root });

    const text = await readFile(join(root, 'wiki', 'a.md'), 'utf8');
    const parsed = parseBlocks(text);
    expect(parsed.errors).toEqual([]);
    const entries = parsed.blocks.find((block) => block.key === 'entries');
    const entriesText = text.slice(entries!.contentStart, entries!.contentEnd);
    expect(entriesText.split('\n').filter((line) => line.startsWith('- ')).length).toBe(3);
    await store.close();
  }, 30_000);
});
