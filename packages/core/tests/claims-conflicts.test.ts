import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { computeStoredConflicts, conflictKeyOf } from '@lintwiki/core/claims/conflicts-db';
import { persistNormalizedClaims } from '@lintwiki/core/claims/persist';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import { appendAdjudicationToFile } from '@lintwiki/core/adjudication/append';
import type { NormalizedClaims } from '@lintwiki/core/claims/types';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-conflicts-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, 'sources', 'a.md'), '# 缓存\n\n## 要点\n- 缓存十分钟过期。\n- 缓存一天过期。\n');
  await writeFile(join(root, 'wiki', 'a.md'), '# 缓存\n\n<!-- wiki:auto:start key=entries -->\n<!-- wiki:auto:end key=entries -->\n');
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  return { root, config };
}

function claim(object: string, key: string) {
  return {
    claimKey: key,
    subject: '缓存',
    predicate: '过期时间',
    object,
    text: `缓存${object}过期。`,
    evidence: [{ sourcePath: 'a.md', startLine: 4, endLine: 4, quote: object }],
    confidence: 1,
    provider: 'local-deterministic' as const,
    sourceHash: 'h',
  };
}

const PROVENANCE = {
  provider: 'local-deterministic' as const,
  model: null,
  promptVersion: 'claims-v1',
  inputHash: 'ih',
  sourceHash: 'h',
  inputTokens: 10,
  outputTokens: 10,
  estimatedCostUsd: 0,
};

describe('冲突计算', () => {
  it('同一主题关系、不同结论产生冲突组', async () => {
    const { root } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const normalized: NormalizedClaims = { claims: [claim('十分钟', 'c1'), claim('一天', 'c2')], dropped: [] };
    await persistNormalizedClaims({ store, pageKey: 'a', sourceContent: '', claims: normalized, provenance: PROVENANCE, usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 } });

    const conflicts = computeStoredConflicts(await store.listAllClaims());
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.subject).toBe('缓存');
    expect(conflicts[0]?.predicate).toBe('过期时间');
    expect(conflicts[0]?.claims.map((item) => item.object).sort()).toEqual(['一天', '十分钟']);
    expect(conflicts[0]?.conflictKey).toBe(conflictKeyOf({ pageKey: 'a', subject: '缓存', predicate: '过期时间' }));
    await store.close();
  });

  it('结论相同不产生冲突', async () => {
    const { root } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const normalized: NormalizedClaims = { claims: [claim('十分钟', 'c1'), claim('十分钟', 'c2')], dropped: [] };
    await persistNormalizedClaims({ store, pageKey: 'a', sourceContent: '', claims: normalized, provenance: PROVENANCE, usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 } });

    expect(computeStoredConflicts(await store.listAllClaims())).toHaveLength(0);
    await store.close();
  });

  it('驳回的 Claim 不参与分组', async () => {
    const { root } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const normalized: NormalizedClaims = { claims: [claim('十分钟', 'c1'), claim('一天', 'c2')], dropped: [] };
    await persistNormalizedClaims({ store, pageKey: 'a', sourceContent: '', claims: normalized, provenance: PROVENANCE, usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 } });

    const all = await store.listAllClaims();
    expect(computeStoredConflicts(all, { rejectedKeys: new Set(['c2']) })).toHaveLength(0);
    await store.close();
  });

  it('同一对象的多条证据不重复参与冲突', async () => {
    const { root } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await persistNormalizedClaims({ store, pageKey: 'a', sourceContent: '', claims: { claims: [claim('A', 'a1'), claim('a', 'a2'), claim('B', 'b')], dropped: [] }, provenance: PROVENANCE, usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 } });
    const conflict = computeStoredConflicts(await store.listAllClaims())[0];
    expect(conflict?.claims.map((claim) => claim.object).sort()).toEqual(['A', 'B']);
    expect(conflict?.claims.map((claim) => claim.claimKey)).toContain('a1');
    await store.close();
  });

  it('恢复出来的空三元组不参与分组', async () => {
    const { root } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await store.upsertClaims('a', 'entries', [
      {
        claimKey: 'r1', pageKey: 'a', blockKey: 'entries', text: '恢复条目一', sourcePath: 'a.md',
        startLine: 1, endLine: 1, provider: 'recovered-index', sourceHash: '', confidence: null,
        createdAt: new Date().toISOString(), subject: '', predicate: '', object: '',
      },
      {
        claimKey: 'r2', pageKey: 'a', blockKey: 'entries', text: '恢复条目二', sourcePath: 'a.md',
        startLine: 2, endLine: 2, provider: 'recovered-index', sourceHash: '', confidence: null,
        createdAt: new Date().toISOString(), subject: '', predicate: '', object: '',
      },
    ]);

    expect(computeStoredConflicts(await store.listAllClaims())).toHaveLength(0);
    await store.close();
  });

  it('冲突指纹稳定，重复计算不变', async () => {
    const { root } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const normalized: NormalizedClaims = { claims: [claim('十分钟', 'c1'), claim('一天', 'c2')], dropped: [] };
    await persistNormalizedClaims({ store, pageKey: 'a', sourceContent: '', claims: normalized, provenance: PROVENANCE, usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 } });

    const first = computeStoredConflicts(await store.listAllClaims())[0]?.conflictKey;
    const second = computeStoredConflicts(await store.listAllClaims())[0]?.conflictKey;
    expect(first).toBeDefined();
    expect(first).toBe(second);
    await store.close();
  });
});

describe('CLAIM_CONFLICT 的 Lint 生命周期', () => {
  it('冲突进入问题列表，驳回负方后自动 resolved', async () => {
    const { root, config } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const normalized: NormalizedClaims = { claims: [claim('十分钟', 'c1'), claim('一天', 'c2')], dropped: [] };
    await persistNormalizedClaims({ store, pageKey: 'a', sourceContent: '', claims: normalized, provenance: PROVENANCE, usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 } });

    const first = await runLintSuite({ config, store, baseDir: root });
    expect(first.created).toBeGreaterThan(0);
    const conflictIssue = (await store.listIssues()).find((issue) => issue.ruleId === 'CLAIM_CONFLICT');
    expect(conflictIssue).toBeDefined();
    expect(conflictIssue?.severity).toBe('warning');
    expect(conflictIssue?.status).toBe('open');

    // 人手裁决：驳回其中一方
    await appendAdjudicationToFile(join(root, '.lintwiki', 'adjudications.jsonl'), {
      id: 'evt-reject-c2',
      targetType: 'claim',
      targetKey: 'c2',
      decision: 'reject',
      actor: 'local-user',
      note: '',
      evidenceSnapshotHash: 'snap',
      createdAt: new Date().toISOString(),
    });

    await runLintSuite({ config, store, baseDir: root });
    const after = (await store.listIssues()).find((issue) => issue.ruleId === 'CLAIM_CONFLICT');
    expect(after?.status).toBe('resolved');
    await store.close();
  });
});
