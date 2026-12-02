/**
 * 问题裁决面板的纯逻辑（不挂组件状态，便于单测）。
 * 规则：每次打开一条问题都必须从空草稿开始；没做选择时不能提交——
 * 默认「暂缓」会把一条永远生效不了的裁决事件写进日志，用户却以为已处理。
 */
export type DecisionValue = 'accept' | 'reject' | 'merge' | 'defer' | 'mute';

export interface DecisionDraft {
  decision: DecisionValue | null;
  note: string;
}

export function emptyDecisionDraft(): DecisionDraft {
  return { decision: null, note: '' };
}

export function canSubmitDecision(draft: DecisionDraft): boolean {
  return draft.decision !== null;
}

export const DECISION_LABELS: Record<DecisionValue, string> = {
  accept: '确认这条结论',
  reject: '驳回这条结论',
  merge: '与已有内容合并',
  defer: '暂缓处理',
  mute: '不再提示',
};
