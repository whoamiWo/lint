/** 问题列表批量选择与键盘导航纯逻辑（便于在无 DOM 环境单测）。 */
export function toggleIssueSelection(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
}

export function pruneSelection(selected: readonly string[], visibleIds: readonly string[]): string[] {
  const visible = new Set(visibleIds);
  return selected.filter((id) => visible.has(id));
}

export function stepActiveIndex(current: number, count: number, delta: number): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return delta >= 0 ? 0 : count - 1;
  return (current + delta + count) % count;
}

/** 键盘快捷键是否应生效：焦点在输入框/文本域/下拉框或带修饰键时不劫持。 */
export function shouldHandleIssueKey(input: {
  key: string;
  targetTag?: string;
  targetEditable?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): boolean {
  if (input.ctrlKey || input.metaKey || input.altKey) return false;
  const tag = (input.targetTag ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || input.targetEditable) return false;
  return ['j', 'k', 'ArrowDown', 'ArrowUp', 'x', 'Enter'].includes(input.key);
}

export type BatchDecision = 'accept' | 'mute' | 'defer';

export const BATCH_DECISION_LABEL: Record<BatchDecision, string> = {
  accept: '确认通过',
  mute: '不再提示',
  defer: '暂缓处理',
};
