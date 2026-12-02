import { describe, expect, it } from 'vitest';
import { overviewNotice } from '../src/overview';

describe('刷新提示合并（S7.46）', () => {
  it('apply 的部分失败提示不能被成功刷新清空', () => {
    expect(overviewNotice([], 'Markdown 已写入，但索引更新失败。')).toBe('Markdown 已写入，但索引更新失败。');
  });

  it('区块失败与 apply 结果同时显示', () => {
    expect(overviewNotice(['候选结论'], 'Markdown 已写入，但全库检查失败。')).toContain('Markdown 已写入，但全库检查失败。');
    expect(overviewNotice(['候选结论'], 'Markdown 已写入，但全库检查失败。')).toContain('候选结论');
  });

  it('无重要提示且区块失败时保留区块诊断', () => {
    expect(overviewNotice(['问题列表'], null)).toContain('问题列表');
    expect(overviewNotice([], null)).toBeNull();
  });
});
