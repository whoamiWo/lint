import { describe, expect, it } from 'vitest';
import { applyConflictDecision, type ConflictClaimRef } from '../src/adjudication/claims';
import type { AdjudicationEvent } from '../src/adjudication/types';

const claim = (claimKey: string): ConflictClaimRef => ({
  claimKey, text: claimKey, sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'test',
});

describe('冲突裁决写入顺序（S7.141）', () => {
  it('问题事件写入失败时不提前提交成员裁决', async () => {
    const events: AdjudicationEvent[] = [];
    await expect(applyConflictDecision({
      events: [], pageKey: 'p', conflictKey: 'c', decision: 'resolve',
      store: {
        listIssues: async () => [{
          id: 'i', fingerprint: 'f', ruleId: 'CLAIM_CONFLICT', severity: 'warning', pageKey: 'p',
          blockKey: null, sourcePath: null, line: 1, message: 'm', hint: '', evidence: 'c',
          status: 'open', resolvedAt: null, firstSeenAt: '1', lastSeenAt: '1',
        }],
        setIssueStatus: async () => undefined,
      },
      append: async (event) => {
        if (event.targetType === 'issue') throw new Error('模拟问题事件追加失败');
        events.push(event);
      },
      winner: claim('a'), members: [claim('a'), claim('b')], now: '1',
    })).rejects.toThrow('模拟问题事件追加失败');
    expect(events).toEqual([]);
  });
});
