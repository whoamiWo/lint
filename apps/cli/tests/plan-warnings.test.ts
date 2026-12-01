import { describe, expect, it } from 'vitest';
import { formatPlanSummary } from '../src/commands/preview';
import type { CompilePlan } from '@lintwiki/core/plan';

function plan(overrides: Partial<CompilePlan> = {}): CompilePlan {
  return {
    version: 1,
    id: 'p1',
    createdAt: '2026-01-01T00:00:00.000Z',
    inputsHash: 'h',
    compilerVersion: 'test',
    provider: 'local-deterministic',
    scanned: 1,
    sourceHashes: {},
    changedSources: [],
    pages: [],
    skipped: [],
    estimate: { inputChars: 0, estimatedTokens: 0, estimatedCostUsd: 0, requiresConfirmation: false },
    scope: { checkedPages: 0, uncheckedPages: 0, checkedPageKeys: [] },
    warnings: [],
    ...overrides,
  } as CompilePlan;
}

describe('预览摘要里的提醒', () => {
  it('条目被截断必须让用户看到（这是内容丢失）', () => {
    // 回归：build-plan 产出 warnings（截断/来源删除/多来源合并），
    // 但 formatPlanSummary 与 Web 的 PlanReview 都不渲染，用户以为内容全部导入了。
    const summary = formatPlanSummary(plan({ warnings: ['a.md 的条目超过上限，已截断。'] }));
    expect(summary).toContain('a.md');
    expect(summary).toContain('已截断');
  });

  it('来源被删除但页面保留也要提示', () => {
    const summary = formatPlanSummary(
      plan({ warnings: ['old.md 已删除；保留 Wiki 页面 docs/old，不会自动删除内容。'] }),
    );
    expect(summary).toContain('old.md');
    expect(summary).toContain('保留 Wiki 页面');
  });

  it('没有提醒时不额外占位', () => {
    const summary = formatPlanSummary(plan());
    expect(summary).not.toContain('提醒');
  });
});
