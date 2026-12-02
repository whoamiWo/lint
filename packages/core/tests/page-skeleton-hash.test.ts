import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { parseBlocks } from '../src/markdown/block';
import { sha256 } from '../src/markdown/scan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('新建页面的区块哈希与磁盘一致', () => {
  it('create 计划落盘后，磁盘区块内容哈希等于计划里的 nextHash', async () => {
    // 回归：renderPageSkeleton 用 join('\n') 在区块内容后多嵌一个空行，
    // 磁盘区块内容 ≠ 计划 nextHash；repairIndex 以磁盘为准写基线，
    // 下一次预览里完全没变的区块被判成 write（幽灵重写）。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-skeleton-hash-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(
      join(root, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条要点。\n');

    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config, store, baseDir: root });
    expect(plan.pages[0]?.action).toBe('create');
    await applyPlan({ config, store, planId: plan.id, baseDir: root });

    const disk = await readFile(join(root, 'wiki', 'a.md'), 'utf8');
    const spans = parseBlocks(disk).blocks;
    for (const block of plan.pages[0]?.blocks ?? []) {
      const span = spans.find((item) => item.key === block.blockKey);
      expect(span, `区块 ${block.blockKey} 应存在于磁盘页面`).toBeDefined();
      expect(sha256(disk.slice(span!.contentStart, span!.contentEnd))).toBe(block.nextHash);
    }

    // 只改一条来源条目后，未变化的 summary 区块不应被判 write。
    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 改过的要点。\n');
    const second = await buildPlan({ config, store, baseDir: root });
    const summary = second.pages[0]?.blocks.find((block) => block.blockKey === 'summary');
    expect(summary?.action).toBe('noop');
    await store.close();
  });
});
