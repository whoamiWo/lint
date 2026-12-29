import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlanReview, type PlanView } from '../src/components/PlanReview';

function view(): PlanView {
  return {
    pages: [
      { pageKey: 'a', action: 'create', blocks: [] },
      { pageKey: 'b', action: 'update', blocks: [] },
      { pageKey: 'c', action: 'conflict', blocks: [] },
    ],
    skipped: [],
    scope: { checkedPages: 3, uncheckedPages: 0 },
    estimate: { estimatedTokens: 10, estimatedCostUsd: 0, requiresConfirmation: false },
  };
}

describe('PlanReview 逐页勾选', () => {
  it('可写页渲染勾选框并默认全选，冲突页不渲染勾选框', () => {
    const html = renderToStaticMarkup(<PlanReview plan={view()} onApply={() => undefined} busy={false} />);
    expect(html.match(/type="checkbox"/g)?.length).toBe(2);
    expect(html).toContain('应用变更（2 页）');
    expect(html).toContain('取消全选');
  });
});
