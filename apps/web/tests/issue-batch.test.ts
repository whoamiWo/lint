import { describe, expect, it } from 'vitest';
import {
  pruneSelection,
  shouldHandleIssueKey,
  stepActiveIndex,
  toggleIssueSelection,
} from '../src/issue-batch';

describe('问题列表批量选择与键盘导航', () => {
  it('勾选切换与列表刷新后剔除已不可见的选中项', () => {
    expect(toggleIssueSelection([], 'a')).toEqual(['a']);
    expect(toggleIssueSelection(['a'], 'a')).toEqual([]);
    expect(pruneSelection(['a', 'b', 'c'], ['b'])).toEqual(['b']);
  });

  it('j/k 循环导航且空列表返回 -1', () => {
    expect(stepActiveIndex(-1, 3, 1)).toBe(0);
    expect(stepActiveIndex(2, 3, 1)).toBe(0);
    expect(stepActiveIndex(0, 3, -1)).toBe(2);
    expect(stepActiveIndex(0, 0, 1)).toBe(-1);
  });

  it('在输入框内、带 Ctrl/Meta/Alt 时不劫持键盘；普通按键才响应', () => {
    expect(shouldHandleIssueKey({ key: 'j', targetTag: 'INPUT' })).toBe(false);
    expect(shouldHandleIssueKey({ key: 'j', targetTag: 'TEXTAREA' })).toBe(false);
    expect(shouldHandleIssueKey({ key: 'j', targetEditable: true })).toBe(false);
    expect(shouldHandleIssueKey({ key: 'j', targetTag: 'DIV', ctrlKey: true })).toBe(false);
    expect(shouldHandleIssueKey({ key: 'j', targetTag: 'DIV', metaKey: true })).toBe(false);
    expect(shouldHandleIssueKey({ key: 'j', targetTag: 'DIV' })).toBe(true);
    expect(shouldHandleIssueKey({ key: 'Enter', targetTag: 'BODY' })).toBe(true);
    expect(shouldHandleIssueKey({ key: 'a', targetTag: 'BODY' })).toBe(false);
  });
});
