import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { persistNormalizedClaims } from '@lintwiki/core/claims/persist';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import type { NormalizedClaims } from '@lintwiki/core/claims/types';
import { handleApi } from '../src/routes';
import { openWorkspace } from '../src/workspace';

const directories: string[] = [];
const opened: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((workspace) => workspace.close()));
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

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

async function seeded() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-conflict-api-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'a.md'), '# 缓存\n\n## 要点\n- 缓存十分钟过期。\n- 缓存一天过期。\n');
  await writeFile(join(root, 'wiki', 'a.md'), '# 缓存\n\n<!-- wiki:auto:start key=entries -->\n<!-- wiki:auto:end key=entries -->\n');

  const workspace = await openWorkspace(root);
  opened.push(workspace);
  const normalized: NormalizedClaims = { claims: [claim('十分钟', 'c1'), claim('一天', 'c2')], dropped: [] };
  await persistNormalizedClaims({
    store: workspace.store,
    pageKey: 'a',
    sourceContent: '',
    claims: normalized,
    provenance: PROVENANCE,
    usage: { inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0 },
  });
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  await runLintSuite({ config, store: workspace.store, baseDir: root });
  return { root, workspace };
}

describe('冲突 API', () => {
  it('GET /api/conflicts 返回冲突组与成员证据', async () => {
    const { workspace } = await seeded();
    const result = await handleApi(workspace, { method: 'GET', path: '/api/conflicts', body: undefined });

    expect(result.status).toBe(200);
    const body = result.body as { conflicts: Array<Record<string, unknown>> };
    expect(body.conflicts).toHaveLength(1);
    const conflict = body.conflicts[0] as { subject: string; claims: Array<{ claimKey: string; sourcePath: string }> };
    expect(conflict.subject).toBe('缓存');
    expect(conflict.claims.map((item) => item.claimKey).sort()).toEqual(['c1', 'c2']);
    expect(conflict.claims[0]?.sourcePath).toBe('a.md');
  });

  it('选择胜方后：胜方 accepted、负方 rejected、冲突消失、问题 resolved', async () => {
    const { root, workspace } = await seeded();
    const list = await handleApi(workspace, { method: 'GET', path: '/api/conflicts', body: undefined });
    const conflict = (list.body as { conflicts: Array<{ conflictKey: string }> }).conflicts[0];

    const result = await handleApi(workspace, {
      method: 'POST',
      path: '/api/conflicts/adjudicate',
      body: { conflictKey: conflict?.conflictKey, winnerClaimKey: 'c1' },
    });
    expect(result.status).toBe(200);
    expect((result.body as { rejected: number }).rejected).toBe(1);

    const after = await handleApi(workspace, { method: 'GET', path: '/api/conflicts', body: undefined });
    expect((after.body as { conflicts: unknown[] }).conflicts).toHaveLength(0);

    const claims = await handleApi(workspace, { method: 'GET', path: '/api/claims', body: undefined });
    const statuses = new Map(
      (claims.body as Array<{ claimKey: string; status: string }>).map((item) => [item.claimKey, item.status]),
    );
    expect(statuses.get('c1')).toBe('accepted');
    expect(statuses.get('c2')).toBe('rejected');

    const issue = (await workspace.store.listIssues()).find((item) => item.ruleId === 'CLAIM_CONFLICT');
    expect(issue?.status).toBe('resolved');

    // 裁决写入 JSONL 且胜方带 payload
    const jsonl = await readFile(join(root, '.lintwiki', 'adjudications.jsonl'), 'utf8');
    const events = jsonl.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    const accepted = events.find((event) => event.decision === 'accept');
    expect((accepted?.payload as { text: string }).text).toBe('缓存十分钟过期。');
    expect(events.filter((event) => event.decision === 'reject')).toHaveLength(1);
  });

  it('并发选择不同胜方仅一个成功（S7.163）', async () => {
    const { workspace } = await seeded();
    const list = await handleApi(workspace, { method: 'GET', path: '/api/conflicts', body: undefined });
    const conflictKey = (list.body as { conflicts: Array<{ conflictKey: string }> }).conflicts[0]!.conflictKey;
    const adjudicate = (winnerClaimKey: string) => handleApi(workspace, {
      method: 'POST', path: '/api/conflicts/adjudicate', body: { conflictKey, winnerClaimKey },
    });
    const results = await Promise.all([adjudicate('c1'), adjudicate('c2')]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const success = results.find((result) => result.status === 200)!;
    const winner = (success.body as { winner: string }).winner;
    const claims = await handleApi(workspace, { method: 'GET', path: '/api/claims', body: undefined });
    const statuses = new Map((claims.body as Array<{ claimKey: string; status: string }>).map((item) => [item.claimKey, item.status]));
    expect(statuses.get(winner)).toBe('accepted');
    expect(statuses.get(winner === 'c1' ? 'c2' : 'c1')).toBe('rejected');
  });

  it('胜方不在冲突组内时拒绝', async () => {
    const { workspace } = await seeded();
    const list = await handleApi(workspace, { method: 'GET', path: '/api/conflicts', body: undefined });
    const conflict = (list.body as { conflicts: Array<{ conflictKey: string }> }).conflicts[0];

    const result = await handleApi(workspace, {
      method: 'POST',
      path: '/api/conflicts/adjudicate',
      body: { conflictKey: conflict?.conflictKey, winnerClaimKey: 'not-in-group' },
    });
    expect(result.status).toBe(400);
  });

  it('未知冲突返回 404', async () => {
    const { workspace } = await seeded();
    const result = await handleApi(workspace, {
      method: 'POST',
      path: '/api/conflicts/adjudicate',
      body: { conflictKey: 'nope', winnerClaimKey: 'c1' },
    });
    expect(result.status).toBe(404);
  });

  it('缺少字段返回 400', async () => {
    const { workspace } = await seeded();
    const result = await handleApi(workspace, {
      method: 'POST',
      path: '/api/conflicts/adjudicate',
      body: { conflictKey: 'x' },
    });
    expect(result.status).toBe(400);
  });

  it('非字符串 note 不会写入冲突裁决', async () => {
    const { workspace } = await seeded();
    const result = await handleApi(workspace, {
      method: 'POST', path: '/api/conflicts/adjudicate',
      body: { conflictKey: 'x', winnerClaimKey: 'y', note: { bad: true } },
    });
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ code: 'CONFIG_INVALID', details: { field: 'note' } });
    await expect(readFile(join(workspace.root, '.lintwiki', 'adjudications.jsonl'), 'utf8')).rejects.toThrow();
  });
});
