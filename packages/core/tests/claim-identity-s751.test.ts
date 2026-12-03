import { describe, expect, it } from 'vitest';
import { foldClaimDecisions } from '../src/adjudication/claims';
import { legacyEvidenceKey } from '../src/claims/normalize';

const base = { id: '1', targetType: 'claim' as const, actor: 'local-user', note: '', createdAt: '1', evidenceSnapshotHash: 'x' };
describe('裁决身份迁移（S7.51）', () => {
  it('同一结论新旧键以最后事件为准，不接受且驳回', () => {
    const identity = { subject: 's', predicate: 'p', object: 'o' };
    const evidence = { sourcePath: 'a.md', startLine: 2, endLine: 2 };
    const oldKey = legacyEvidenceKey(identity, evidence);
    const result = foldClaimDecisions([
      { ...base, targetKey: oldKey, decision: 'accept', payload: { ...evidence, text: 'text' } },
      { ...base, id: '2', targetKey: 'stable-key', decision: 'reject', createdAt: '2', legacyTargetKeys: [oldKey] },
    ]);
    expect(result.accepted).toEqual([]);
    expect(result.rejectedKeys).toContain('stable-key');
  });
});
