import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import { SqliteStore } from '@lintwiki/storage/store';
import * as jsonl from '../src/adjudication/jsonl.js';

const directories: string[] = [];
const stores: SqliteStore[] = [];

function sourceText(index: number, extra = false): string {
  const lines = [`---`, `wiki_page: p${index}`, `---`, `# 来源 ${index}`, ``, `## 决定`, `- 结论 ${index}。`];
  if (extra) lines.push(`- 补充结论 ${index}。`);
  return `${lines.join('\n')}\n`;
}

async function setup(pageCount = 3) {
  const root = await mkdtemp(join(tmpdir(), 'lw-apply-perf-'));
  directories.push(root);
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  for (let index = 0; index < pageCount; index += 1) {
    await writeFile(join(root, 'sources', `s${index}.md`), sourceText(index));
  }
  const config = parseConfig({ sources: join(root, 'sources'), wiki: join(root, 'wiki') });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  stores.push(store);
  return { root, config, store };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(stores.splice(0).map((store) => store.close().catch(() => undefined)));
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));
});

describe('apply 与 lint 性能回归（S7.186）', () => {
  it('apply 不为每个区块重复计算裁决哈希', async () => {
    const ws = await setup(3);
    const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: ws.store, planId: plan.id, baseDir: ws.root });
    for (let index = 0; index < 3; index += 1) {
      await writeFile(join(ws.root, 'sources', `s${index}.md`), sourceText(index, true));
    }
    const update = await buildPlan({ config: ws.config, store: ws.store, baseDir: ws.root });
    const foldSpy = vi.spyOn(jsonl, 'parseAdjudicationsDetailed');
    const applyResult = await applyPlan({ config: ws.config, store: ws.store, planId: update.id, baseDir: ws.root });
    expect(applyResult.writtenFiles.length).toBe(3);
    // 裁决哈希最多在阶段 0 与阶段 A 前各算一次（外加阶段 B provenance 一次），绝不按区块数线性增长。
    expect(foldSpy.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('runLintSuite 不通过 isIssueSuppressed 内部逐条重复 fold 裁决', async () => {
    const ws = await setup(4);
    await writeFile(join(ws.root, 'wiki', 'p0.md'), '---\n---\n# P0\n\n- 无来源行\n');
    await writeFile(join(ws.root, 'wiki', 'p1.md'), '---\n---\n# P1\n\n- 无来源行\n');
    const foldSpy = vi.spyOn(jsonl, 'foldAdjudications');
    await runLintSuite({ config: ws.config, store: ws.store, baseDir: ws.root });
    expect(foldSpy.mock.calls.length).toBe(1); // 仅 foldAdjudications 一次（foldClaimDecisions 复用）
  });
});
