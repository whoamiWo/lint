import { useState } from 'react';
import { blockActionLabel, pageActionLabel, pageReasonLabel, skippedReasonLabel } from '../plan-view';
import { blockChangeSummary, buildDiffPreview } from '../plan-diff';
import { blockKeyLabel } from '../block-labels';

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

export interface PlanView {
  pages: PlanPageView[];
  skipped: Array<{ path: string; reason: string }>;
  scope: { checkedPages: number; uncheckedPages: number };
  estimate: { estimatedTokens: number; estimatedCostUsd: number | null; requiresConfirmation: boolean };
  /** 生成时的提醒：条目被截断、来源已删除但页面保留、多来源合并。 */
  warnings?: string[];
}

function DiffBody({ block }: { block: PlanBlockView }) {
  const [expanded, setExpanded] = useState(false);
  const preview = buildDiffPreview(block.diff.rows);
  const rows: Array<{ kind: string; text: string; omitted?: number }> = expanded ? block.diff.rows : preview.rows;
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          <span title={block.blockKey}>{blockKeyLabel(block.blockKey)}区块</span> · {blockActionLabel(block.action)} · {blockChangeSummary(block.action, block.diff.added, block.diff.removed)}
        </span>
        {preview.hasMore && (
          <button
            type="button"
            className="text-xs text-emerald-700 hover:underline"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? '收起未改动段落' : `展开完整改动（含未变化的 ${preview.omittedTotal} 行）`}
          </button>
        )}
      </div>
      <pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-50 p-2 text-[11px] leading-relaxed">
        {rows.map((row, index) =>
          row.kind === 'omitted' ? (
            <div key={`omit-${index}`} className="text-slate-400">… 省略未改动的 {row.omitted} 行 …</div>
          ) : (
            <div
              key={`${block.blockKey}-${index}`}
              className={row.kind === 'add' ? 'text-emerald-700' : row.kind === 'remove' ? 'text-red-600' : 'text-slate-500'}
            >
              {row.kind === 'add' ? '+ ' : row.kind === 'remove' ? '- ' : '  '}
              {row.text}
            </div>
          ),
        )}
      </pre>
    </div>
  );
}

export function selectablePageKeys(plan: PlanView): string[] {
  return plan.pages.filter((page) => page.action === 'create' || page.action === 'update').map((page) => page.pageKey);
}

export function PlanReview({ plan, onApply, busy }: { plan: PlanView; onApply: (pageKeys?: string[]) => void; busy: boolean }) {
  const actionable = plan.pages.filter((page) => page.action === 'create' || page.action === 'update');
  const blocked = plan.pages.filter((page) => page.action === 'conflict' || page.action === 'skipped');
  const allKeys = selectablePageKeys(plan);
  const [selected, setSelected] = useState<string[]>(allKeys);
  // 预览刷新后计划 id/页面集合变化时，只保留仍然可写的已选项；新出现的可写页默认勾选。
  const [seenKeys, setSeenKeys] = useState(allKeys);
  if (seenKeys.join('\0') !== allKeys.join('\0')) {
    const kept = selected.filter((key) => allKeys.includes(key));
    const added = allKeys.filter((key) => !seenKeys.includes(key));
    setSeenKeys(allKeys);
    setSelected([...new Set([...kept, ...added])]);
  }

  const toggle = (pageKey: string) => {
    setSelected((current) => current.includes(pageKey) ? current.filter((key) => key !== pageKey) : [...current, pageKey]);
  };
  const allSelected = selected.length === allKeys.length && allKeys.length > 0;
  const unselectedCount = allKeys.length - selected.length;

  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">将要做出的变更</h2>
        <div className="flex items-center gap-3">
          {allKeys.length > 1 && (
            <button
              type="button"
              className="text-xs text-emerald-700 hover:underline disabled:opacity-40"
              disabled={busy}
              onClick={() => setSelected(allSelected ? [] : allKeys)}
            >
              {allSelected ? '取消全选' : '全选'}
            </button>
          )}
          <button
            type="button"
            className="rounded bg-slate-900 px-3 py-1.5 text-xs text-white disabled:opacity-40"
            disabled={busy || selected.length === 0}
            onClick={() => onApply(selected.length === allKeys.length ? undefined : selected)}
          >
            {busy ? '正在应用…' : `应用变更（${selected.length} 页）`}
          </button>
        </div>
      </div>

      {unselectedCount > 0 && (
        <p className="mt-2 rounded bg-slate-50 p-2 text-xs text-slate-600">
          已取消勾选 {unselectedCount} 个页面；本次不会写入它们，对应来源也不会标记为已同步，下次预览仍会列出。
        </p>
      )}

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
        {plan.pages.map((page) => {
          const canWrite = page.action === 'create' || page.action === 'update';
          return (
          <article key={page.pageKey} className={`rounded border border-slate-200 p-3 ${canWrite && !selected.includes(page.pageKey) ? 'opacity-60' : ''}`}>
            <div className="flex items-center justify-between text-xs">
              {canWrite ? (
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={selected.includes(page.pageKey)}
                    disabled={busy}
                    onChange={() => toggle(page.pageKey)}
                  />
                  {page.pageKey}
                </label>
              ) : (
                <span className="font-medium">{page.pageKey}</span>
              )}
              <span className="text-slate-500">{pageActionLabel(page.action)}</span>
            </div>
            {page.reason && <p className="mt-1 text-xs text-amber-700">{pageReasonLabel(page.reason)}</p>}
            {page.blocks.filter((block) => block.action !== 'noop').map((block) => (
              <DiffBody key={block.blockKey} block={block} />
            ))}
          </article>
          );
        })}
      </div>

      {blocked.length > 0 && (
        <p className="mt-3 rounded bg-amber-50 p-2 text-xs text-amber-800">
          有 {blocked.length} 个页面需要你手动处理，本次不会覆盖它们。
        </p>
      )}
    </section>
  );
}
