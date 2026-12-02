export interface PlanBlockView {
  blockKey: string;
  action: string;
  diff: { added: number; removed: number; rows: Array<{ kind: string; text: string }> };
}

export interface PlanPageView {
  pageKey: string;
  action: string;
  reason?: string;
  blocks: PlanBlockView[];
}

import { blockActionLabel, pageActionLabel, pageReasonLabel, skippedReasonLabel } from '../plan-view';

export interface PlanView {
  pages: PlanPageView[];
  skipped: Array<{ path: string; reason: string }>;
  scope: { checkedPages: number; uncheckedPages: number };
  estimate: { estimatedTokens: number; estimatedCostUsd: number | null; requiresConfirmation: boolean };
  /** 生成时的提醒：条目被截断、来源已删除但页面保留、多来源合并。 */
  warnings?: string[];
}

export function PlanReview({ plan, onApply, busy }: { plan: PlanView; onApply: () => void; busy: boolean }) {
  const actionable = plan.pages.filter((page) => page.action === 'create' || page.action === 'update');
  const blocked = plan.pages.filter((page) => page.action === 'conflict' || page.action === 'skipped');

  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">将要做出的变更</h2>
        <button
          type="button"
          className="rounded bg-slate-900 px-3 py-1.5 text-xs text-white disabled:opacity-40"
          disabled={busy || actionable.length === 0}
          onClick={onApply}
        >
          {busy ? '正在应用…' : `应用变更（${actionable.length} 页）`}
        </button>
      </div>

      <p className="mt-2 text-xs text-slate-500">
        已检查 {plan.scope.checkedPages} 个页面，未检查 {plan.scope.uncheckedPages} 个
        {plan.skipped.length > 0 ? ` · 跳过 ${plan.skipped.length} 个来源` : ''} ·
        预计 {plan.estimate.estimatedTokens} tokens ·
        {plan.estimate.estimatedCostUsd === 0 ? ' 本地生成，不产生费用' : ` 约 $${plan.estimate.estimatedCostUsd?.toFixed(4) ?? '未知'}`}
      </p>

      {plan.estimate.requiresConfirmation && (
        <p className="mt-2 rounded bg-amber-50 p-2 text-xs text-amber-800">
          预计消耗超过阈值，点击「应用变更」即确认继续。
        </p>
      )}

      {plan.warnings && plan.warnings.length > 0 && (
        <div className="mt-3 rounded bg-amber-50 p-2 text-xs text-amber-900">
          <p className="font-medium">需要注意</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {plan.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 space-y-3">
        {plan.pages.length === 0 && plan.skipped.length === 0 && <p className="text-sm text-slate-600">没有需要变更的内容。</p>}
        {plan.skipped.length > 0 && (
          <div className="rounded border border-slate-200 p-3">
            <p className="text-xs font-medium text-slate-700">以下 {plan.skipped.length} 个来源本次不会写入 Wiki：</p>
            <ul className="mt-1 space-y-1">
              {plan.skipped.map((item) => (
                <li key={item.path} className="flex items-baseline justify-between gap-2 text-xs text-slate-600">
                  <span className="break-all font-mono">{item.path}</span>
                  <span className="shrink-0 text-amber-700">{skippedReasonLabel(item.reason)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {plan.pages.map((page) => (
          <article key={page.pageKey} className="rounded border border-slate-200 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{page.pageKey}</span>
              <span className="text-slate-500">{pageActionLabel(page.action)}</span>
            </div>
            {page.reason && <p className="mt-1 text-xs text-amber-700">{pageReasonLabel(page.reason)}</p>}
            {page.blocks.filter((block) => block.action !== 'noop').map((block) => (
              <div key={block.blockKey} className="mt-2">
                <p className="text-xs text-slate-600">
                  {block.blockKey} · {blockActionLabel(block.action)} · +{block.diff.added}/-{block.diff.removed} 行
                </p>
                <pre className="mt-1 max-h-40 overflow-auto rounded bg-slate-50 p-2 text-[11px] leading-relaxed">
                  {block.diff.rows.map((row, index) => (
                    <div
                      key={`${block.blockKey}-${index}`}
                      className={row.kind === 'add' ? 'text-emerald-700' : row.kind === 'remove' ? 'text-red-600' : 'text-slate-500'}
                    >
                      {row.kind === 'add' ? '+ ' : row.kind === 'remove' ? '- ' : '  '}
                      {row.text}
                    </div>
                  ))}
                </pre>
              </div>
            ))}
          </article>
        ))}
      </div>

      {blocked.length > 0 && (
        <p className="mt-3 rounded bg-amber-50 p-2 text-xs text-amber-800">
          有 {blocked.length} 个页面需要你手动处理，本次不会覆盖它们。
        </p>
      )}
    </section>
  );
}
