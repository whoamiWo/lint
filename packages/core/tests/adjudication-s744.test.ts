import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendAdjudicationToFile } from '../src/adjudication/append';
import { applyConflictDecision, foldClaimDecisions, isClaimRejected, readClaimDecisions } from '../src/adjudication/claims';
import { parseAdjudications } from '../src/adjudication/jsonl';
import type { AdjudicationEvent } from '../src/adjudication/types';
import { detectConflicts } from '../src/claims/conflict';
import { conflictKeyOf } from '../src/claims/conflicts-db';
import { legacyEvidenceKey, normalizeClaims } from '../src/claims/normalize';

import { SqliteStore } from '@lintwiki/storage';
import type { LlmProviderName } from '../src/ports/llm';

const roots: string[] = [];
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'lintwiki-adj-s744-'));
  roots.push(root);
  return root;
}
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

const provenance = {
  provider: 'local-deterministic' as LlmProviderName,
  model: null,
  promptVersion: 'claims-v1',
  inputHash: 'h', sourceHash: 'h', inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0,
};

function rawClaim(startLine: number) {
  return {
    subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。',
    evidence: [{ sourcePath: 'notes/a.md', startLine, endLine: startLine, quote: '使用 Redis 缓存。' }],
  };
}

function event(targetKey: string, decision: 'accept' | 'reject' | 'defer'): AdjudicationEvent {
  return {
    id: `e-${decision}`, targetType: 'claim', targetKey, decision, actor: 'local-user', note: '',
    evidenceSnapshotHash: 'notes/a.md:3:3', createdAt: '2026-01-01T00:00:00.000Z',
    ...(decision === 'accept'
      ? { payload: { text: '使用 Redis 缓存。', sourcePath: 'notes/a.md', startLine: 3, endLine: 3, provider: 'local-deterministic' as const } }
      : {}),
  };
}

describe('冲突胜方的旧键（S7.170）', () => {
  it('accept 携带胜方旧键，历史接受不会重复保留', async () => {
    const events: AdjudicationEvent[] = [];
    const payload = { text: '使用 Redis。', sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'local-deterministic' as const };
    await applyConflictDecision({
      events: [], pageKey: 'p', conflictKey: 'c', decision: 'resolve',
      store: { listIssues: async () => [], setIssueStatus: async () => undefined },
      append: async (event) => { events.push(event); },
      winner: { claimKey: 'new', legacyTargetKeys: ['old'], ...payload },
      members: [{ claimKey: 'new', legacyTargetKeys: ['old'], ...payload }],
    });
    const winner = events.find((event) => event.targetType === 'claim' && event.decision === 'accept');
    expect(winner?.legacyTargetKeys).toEqual(['old']);
    const folded = foldClaimDecisions([{
      id: 'historical-accept', targetType: 'claim', targetKey: 'old', decision: 'accept', actor: 'local-user',
      note: '', evidenceSnapshotHash: 'a.md:1:1', createdAt: '1', payload,
    }, ...events]);
    expect(folded.accepted.map((claim) => claim.claimKey)).toEqual(['new']);
  });
});

describe('别名裁决折叠（S7.149）', () => {
  it('稳定键驳回后，历史键 accept 不能复活同一结论', () => {
    const base = { targetType: 'claim' as const, actor: 'local-user', note: '', evidenceSnapshotHash: 'x' };
    const decisions = foldClaimDecisions([
      { ...base, id: 'new-reject', targetKey: 'new', decision: 'reject', createdAt: '1', legacyTargetKeys: ['old'] },
      { ...base, id: 'old-accept', targetKey: 'old', decision: 'accept', createdAt: '2',
        payload: { text: '胜方', sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'local-deterministic' } },
    ]);
    expect(decisions.accepted).toEqual([]);
    expect(decisions.rejectedKeys.has('new')).toBe(true);
    expect(decisions.rejectedKeys.has('old')).toBe(true);
  });
});

describe('追加日志自愈（S7.44）', () => {
  it('文件末尾缺换行时先补齐，新事件不与残行粘连', async () => {
    const root = tempRoot();
    const path = join(root, 'adjudications.jsonl');
    // 模拟崩溃留下的半截行（没有结尾换行）。
    writeFileSync(path, JSON.stringify({ ...event('claim:old', 'reject'), id: 'e-old' }));
    await appendAdjudicationToFile(path, { ...event('claim:new', 'reject'), id: 'e-new' });
    const events = parseAdjudications(readFileText(path));
    expect(events).toHaveLength(2);
    expect(events.map((item) => item.targetKey).sort()).toEqual(['claim:new', 'claim:old']);
  });
});

function readFileText(path: string): string {
  return String(require('node:fs').readFileSync(path, 'utf8'));
}

describe('claimKey 与裁决的行号漂移（S7.44）', () => {
  it('claimKey 不含行号：同一结论在来源顶部插入一行后键不变', () => {
    const first = normalizeClaims({ claims: [rawClaim(3)], sourcePath: 'notes/a.md', sourceContent: '# T\n\n使用 Redis 缓存。\n', provenance });
    const second = normalizeClaims({ claims: [rawClaim(4)], sourcePath: 'notes/a.md', sourceContent: '# T\n\n插一行。\n使用 Redis 缓存。\n', provenance });
    expect(first.claims).toHaveLength(1);
    expect(second.claims).toHaveLength(1);
    expect(second.claims[0]!.claimKey).toBe(first.claims[0]!.claimKey);
  });

  it('legacyEvidenceKey 保留旧公式（含行号），用于匹配历史裁决', () => {
    const triple = { subject: '缓存', predicate: '实现', object: 'Redis' };
    const legacy = legacyEvidenceKey(triple, { sourcePath: 'notes/a.md', startLine: 3, endLine: 3 });
    expect(legacy).toMatch(/^[0-9a-f]{64}$/);
    // 行号变化旧键必须变化（它本来就是按行号绑定的）。
    const other = legacyEvidenceKey(triple, { sourcePath: 'notes/a.md', startLine: 9, endLine: 9 });
    expect(other).not.toBe(legacy);
  });

  it('旧键 accept 后稳定键 reject，旧别名不得再渲染', () => {
    const oldKey = 'old-key';
    const newKey = 'new-key';
    const accepted = { ...event(oldKey, 'accept'), id: 'old-accept', createdAt: '1' };
    const rejected = { ...event(newKey, 'reject'), id: 'new-reject', createdAt: '2', legacyTargetKeys: [oldKey] };
    const decisions = readClaimDecisions(`${JSON.stringify(accepted)}\n${JSON.stringify(rejected)}\n`);
    expect(decisions.accepted).toEqual([]);
    expect(decisions.rejectedKeys.has(oldKey)).toBe(true);
  });

  it('非终态 defer 不把旧别名误标为驳回', () => {
    const oldKey = 'old-key';
    const newKey = 'new-key';
    const payload = { text: '结论', sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'local' };
    const events = [
      { ...event(oldKey, 'accept'), id: '1', createdAt: '1', payload },
      { ...event(oldKey, 'defer'), id: '2', createdAt: '2' },
      { ...event(newKey, 'accept'), id: '3', createdAt: '3', legacyTargetKeys: [oldKey], payload },
    ];
    const decisions = foldClaimDecisions(events);
    expect(decisions.rejectedKeys.has(oldKey)).toBe(false);
  });

  it('旧键 accept 后稳定键 reject，旧别名不得再渲染', () => {
    const oldKey = 'old-key';
    const newKey = 'new-key';
    const accepted = { ...event(oldKey, 'accept'), id: 'old-accept', createdAt: '1' };
    const rejected = { ...event(newKey, 'reject'), id: 'new-reject', createdAt: '2', legacyTargetKeys: [oldKey] };
    const decisions = readClaimDecisions(`${JSON.stringify(accepted)}\n${JSON.stringify(rejected)}\n`);
    expect(decisions.accepted).toEqual([]);
    expect(decisions.rejectedKeys.has(oldKey)).toBe(true);
  });

  it('旧键（含行号）的 reject 裁决仍能压住行号漂移后的同一条 claim', () => {
    const claim = {
      claimKey: 'new-semantic-key', subject: '缓存', predicate: '实现', object: 'Redis',
      evidence: [{ sourcePath: 'notes/a.md', startLine: 3, endLine: 3 }],
    };
    const oldKey = legacyEvidenceKey(claim, claim.evidence[0]!);
    const events = [event(oldKey, 'reject')];
    const decisions = readClaimDecisions([JSON.stringify(event(oldKey, 'reject'))].join('\n') + '\n');
    expect(decisions.rejectedKeys.has(oldKey)).toBe(true);
    expect(isClaimRejected(claim, events)).toBe(true);
    expect(isClaimRejected({ ...claim, claimKey: oldKey }, events)).toBe(true);
    expect(isClaimRejected(claim, [])).toBe(false);
  });
});

describe('冲突键统一（S7.44）', () => {
  it('detectConflicts 的 conflictKey 与 conflicts-db 的 conflictKeyOf 一致', () => {
    const normalized = normalizeClaims({
      claims: [
        { subject: '缓存', predicate: '实现', object: 'Redis', text: '甲。', evidence: [{ sourcePath: 'a.md', startLine: 1, endLine: 1, quote: '甲。' }] },
        { subject: '缓存', predicate: '实现', object: 'Memcached', text: '乙。', evidence: [{ sourcePath: 'a.md', startLine: 2, endLine: 2, quote: '乙。' }] },
      ],
      sourcePath: 'a.md', sourceContent: '甲。\n乙。\n', provenance,
    });
    const conflicts = detectConflicts(normalized.claims, { pageKey: 'topics/cache' });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.conflictKey).toBe(conflictKeyOf({ pageKey: 'topics/cache', subject: '缓存', predicate: '实现' }));
  });
});

describe('冲突裁决的统一终态（S7.44）', () => {
  it('胜方不属于冲突组时在写事件前拒绝', async () => {
    const root = tempRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await expect(applyConflictDecision({
        events: [], pageKey: 'p', conflictKey: 'c', decision: 'resolve', store,
      append: async () => { throw new Error('不应写入'); },
      winner: { claimKey: 'outsider', text: 'x', sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'x' },
      members: [{ claimKey: 'member', text: 'y', sourcePath: 'a.md', startLine: 2, endLine: 2, provider: 'x' }],
      })).rejects.toThrow('胜方不属于成员列表');
    } finally { await store.close(); }
  });

  it('重复成员在写事件前拒绝', async () => {
    const root = tempRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const member = { claimKey: 'member', text: 'x', sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'x' };
      await expect(applyConflictDecision({
        events: [], pageKey: 'p', conflictKey: 'c', decision: 'resolve', store,
        append: async () => { throw new Error('不应写入'); }, winner: member, members: [member, member],
      })).rejects.toThrow('重复结论');
    } finally { await store.close(); }
  });

  it('同一冲突重试复用事件 ID，缺失事件可幂等补齐', async () => {
    const root = tempRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const member = (key: string) => ({ claimKey: key, text: key, sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'x' });
      const options = {
        events: [], pageKey: 'p', conflictKey: 'c', decision: 'resolve' as const, store,
        winner: member('a'), members: [member('a'), member('b')],
      };
      const first = await applyConflictDecision({ ...options, append: async () => undefined });
      const second = await applyConflictDecision({ ...options, append: async () => undefined });
      expect(second.event.id).toBe(first.event.id);
    } finally { await store.close(); }
  });

  it('applyConflictDecision 同时写裁决事件、携带 note、并立即关闭对应问题', async () => {
    const root = tempRoot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const key = conflictKeyOf({ pageKey: 'topics/cache', subject: '缓存', predicate: '实现' });
      await store.syncIssues('topics/cache', [{
        fingerprint: 'fp-1', ruleId: 'CLAIM_CONFLICT', severity: 'warning', message: '矛盾结论',
        pageKey: 'topics/cache', blockKey: null, sourcePath: null, hint: '',
        evidence: `${key}:缓存:实现`, line: 1,
      }], '2026-01-01T00:00:00.000Z');

      const result = await applyConflictDecision({
        events: [],
        store,
        append: (item) => appendAdjudicationToFile(join(root, '.lintwiki', 'adjudications.jsonl'), item),
        decision: 'resolve',
        winner: { claimKey: 'k-win', text: '用 Redis。', sourcePath: 'a.md', startLine: 3, endLine: 3, provider: 'local-deterministic' },
        members: [
          { claimKey: 'k-win', text: '用 Redis。', sourcePath: 'a.md', startLine: 3, endLine: 3, provider: 'local-deterministic' },
          { claimKey: 'k-lose', text: '用 Memcached。', sourcePath: 'a.md', startLine: 4, endLine: 4, provider: 'local-deterministic' },
        ],
        conflictKey: key,
        pageKey: 'topics/cache',
        note: '选 Redis：本地环境只有它。',
      });

      expect(result.rejected).toBe(1);
      const decisions = readClaimDecisions(readFileText(join(root, '.lintwiki', 'adjudications.jsonl')));
      expect([...decisions.rejectedKeys]).toEqual(['k-lose']);
      expect(decisions.accepted.map((claim) => claim.claimKey)).toEqual(['k-win']);
      const events = parseAdjudications(readFileText(join(root, '.lintwiki', 'adjudications.jsonl')));
      expect(events.every((item) => item.note === '选 Redis：本地环境只有它。')).toBe(true);
      const issues = await store.listIssues({ pageKey: 'topics/cache' });
      expect(issues[0]?.status).toBe('resolved');
    } finally {
      await store.close();
    }
  });
});
