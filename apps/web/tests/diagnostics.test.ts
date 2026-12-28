import { describe, expect, it } from 'vitest';
import { diagnosticHints, runModeLabel, runStatusLabel, runSummaryText } from '../src/diagnostics';

describe('运行诊断文案', () => {
  it('把运行模式、状态与摘要翻译成人话', () => {
    expect(runModeLabel('apply')).toBe('应用变更');
    expect(runModeLabel('apply', { kind: 'undo' })).toBe('撤销上一次应用');
    expect(runStatusLabel('success')).toBe('已完成');
    expect(runSummaryText({ id: '1', mode: 'apply', status: 'success', startedAt: '2026-01-01T00:00:00Z', finishedAt: null, summary: { kind: 'undo', undoneFiles: 2 } })).toBe('回退了 2 个页面');
  });

  it('按当前状态生成提示（静默问题、恢复记录、可撤销状态与编辑器行定位说明）', () => {
    const hints = diagnosticHints({ totals: { muted: 3 }, recentRuns: [], undoAvailable: true, recoveryCount: 1 });
    expect(hints.some((hint) => hint.includes('3 条问题被设为'))).toBe(true);
    expect(hints.some((hint) => hint.includes('1 条未完成或待处理'))).toBe(true);
    expect(hints.some((hint) => hint.includes('撤销窗口'))).toBe(true);
    expect(hints.some((hint) => hint.includes('LINTWIKI_EDITOR'))).toBe(true);
  });
});
