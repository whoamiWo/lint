import { describe, expect, it } from 'vitest';
import { canSubmitDecision, DECISION_LABELS, emptyDecisionDraft } from '../src/adjudication-view';

describe('裁决草稿（S7.44）', () => {
  it('新草稿为空：未做选择时不能提交', () => {
    const draft = emptyDecisionDraft();
    expect(draft.decision).toBeNull();
    expect(draft.note).toBe('');
    expect(canSubmitDecision(draft)).toBe(false);
  });

  it('做出选择后才可提交', () => {
    expect(canSubmitDecision({ decision: 'reject', note: '' })).toBe(true);
    expect(canSubmitDecision({ decision: 'defer', note: '' })).toBe(true);
  });

  it('每种裁决都有中文标签', () => {
    expect(Object.keys(DECISION_LABELS).sort()).toEqual(['accept', 'defer', 'merge', 'mute', 'reject']);
  });
});
