import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { repairIndex } from '../src/recovery/repair-index';
import { runLintSuite } from '../src/lint/run-suite';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function setup(sources: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-claims-prov-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  for (const [name, content] of Object.entries(sources)) {
    await writeFile(join(root, 'sources', name), content);
  }
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  return { root, config, store };
}

describe('重建索引不丢既有结论的可信度', () => {
  it('再次 apply 后，未被修改的页面不会冒出「证据不足」问题', async () => {
    // 回归：阶段 B 先跑 repairIndex，它用 confidence=null / provider=recovered-index
    // 重写所有页面的 entries claims，未改动页面的真实置信度被抹掉，
    // 下一轮 Lint 就把本地生成的条目全部报成 CLAIM_LOW_EVIDENCE。
    const { root, config, store } = await setup({
      'cache.md': '# 缓存\n\n## 要点\n- 使用 Redis 缓存。\n',
      'deploy.md': '# 部署\n\n## 要点\n- 每晚两点重启。\n',
    });
    try {
      const first = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: first.id, baseDir: root });

      // 只改 deploy.md，cache 页面不动。
      await writeFile(join(root, 'sources', 'deploy.md'), '# 部署\n\n## 要点\n- 每晚三点重启。\n');
      const second = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: second.id, baseDir: root });

      const issues = await store.listIssues({ status: 'open' });
      expect(issues.filter((issue) => issue.ruleId === 'CLAIM_LOW_EVIDENCE')).toEqual([]);

      const cacheClaims = await store.listClaims('cache');
      expect(cacheClaims).toHaveLength(1);
      expect(cacheClaims[0]?.provider).toBe('local-deterministic');
      expect(cacheClaims[0]?.confidence).toBe(1);
    } finally {
      await store.close();
    }
  });

  it('repairIndex 保留同 key 行的置信度与 provider', async () => {
    const { root, config, store } = await setup({ 'a.md': '# A\n\n## 要点\n- 一条要点。\n' });
    try {
      const plan = await buildPlan({ config, store, baseDir: root });
      await applyPlan({ config, store, planId: plan.id, baseDir: root });

      await repairIndex({ config, store, baseDir: root });

      const claims = await store.listClaims('a');
      expect(claims).toHaveLength(1);
      expect(claims[0]?.confidence).toBe(1);
      expect(claims[0]?.provider).toBe('local-deterministic');
    } finally {
      await store.close();
    }
  });

  it('候选结论缺置信度时仍然报「证据不足」', async () => {
    const { root, config, store } = await setup({ 'a.md': '# A\n\n## 要点\n- 一条。\n' });
    try {
      await store.upsertClaims('a', 'claims', [{
        claimKey: 'candidate-x',
        pageKey: 'a',
        blockKey: 'claims',
        text: '候选结论',
        sourcePath: 'a.md',
        startLine: 4,
        endLine: 4,
        provider: 'openai',
        sourceHash: '',
        confidence: null,
        createdAt: new Date().toISOString(),
        subject: '主体',
        predicate: '关系',
        object: '客体',
      }]);
      await writeFile(
        join(root, 'wiki', 'a.md'),
        [
          '# A',
          '',
          '<!-- wiki:auto:start key=summary -->',
          '来源：`a.md` · 1 条要点',
          '<!-- wiki:auto:end key=summary -->',
          '',
          '<!-- wiki:auto:start key=entries -->',
          '- 一条。（来源：`a.md:4`）',
          '<!-- wiki:auto:end key=entries -->',
          '',
        ].join('\n'),
      );
      await store.upsertPage({ pageKey: 'a', path: 'a.md', contentHash: 'h', updatedAt: new Date().toISOString() });

      const result = await runLintSuite({ config, store, baseDir: root });
      const issues = await store.listIssues({ status: 'open' });
      expect(result.created).toBeGreaterThan(0);
      expect(issues.some((issue) => issue.ruleId === 'CLAIM_LOW_EVIDENCE')).toBe(true);
    } finally {
      await store.close();
    }
  });
});
