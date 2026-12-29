import { useEffect, useRef, useState } from 'react';
import { visibleEvidence } from '../issue-evidence';
import { issueKindLabel } from '../issue-labels';
import { issueLocationText, issueLocationTitle } from '../block-labels';
import { BATCH_DECISION_LABEL, batchConfirmTransition, type BatchDecision } from '../issue-batch';

export interface IssueView {
  id: string;
  ruleId: string;
  severity: 'error' | 'warning' | 'info';
  status: string;
  pageKey: string;
  blockKey: string | null;
  line: number;
  message: string;
  hint: string;
  evidence: string;
}

const labels = { error: '需处理', warning: '建议处理', info: '提示' };
const styles = {
  error: 'border-red-200 bg-red-50 text-red-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  info: 'border-slate-200 bg-slate-50 text-slate-700',
};

export function IssueList({
  issues,
  onSelect,
  selectedIds,
  onToggle,
  onToggleAll,
  onBatch,
  activeIndex = -1,
  busy = false,
}: {
  issues: IssueView[];
  onSelect: (issue: IssueView) => void;
  selectedIds?: string[];
  onToggle?: (id: string) => void;
  onToggleAll?: (checked: boolean) => void;
  onBatch?: (decision: BatchDecision) => void;
  activeIndex?: number;
  busy?: boolean;
}) {
  const [confirming, setConfirming] = useState<BatchDecision | null>(null);
  const batchBarRef = useRef<HTMLDivElement>(null);
  const checked = selectedIds ?? [];

  // 兑现「点击别处或处理其他问题后自动取消确认」：监听确认区之外的点击与 Escape。
  useEffect(() => {
    if (confirming === null || typeof document === 'undefined') return;
    const onPointerDown = (event: MouseEvent) => {
      if (batchBarRef.current && event.target instanceof Node && batchBarRef.current.contains(event.target)) return;
      setConfirming(batchConfirmTransition(confirming, { type: 'outside' }).confirming);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConfirming(batchConfirmTransition(confirming, { type: 'escape' }).confirming);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [confirming]);

  // 勾选集合变化视为「处理其他问题」：清空待确认，避免对新的选择误执行。
  useEffect(() => {
    setConfirming(null);
  }, [checked.join('\u0000')]);
  const allChecked = issues.length > 0 && checked.length === issues.length;
  const batchEnabled = Boolean(onToggle && onBatch);

  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">待处理问题</h2>
        {issues.length > 0 && <span className="text-xs text-slate-500">{issues.length} 条</span>}
      </div>

      {batchEnabled && issues.length > 0 && (
        <div ref={batchBarRef} className="mt-2 space-y-2 rounded bg-slate-50 p-2 text-xs">
          <label className="flex items-center gap-2 text-slate-600">
            <input
              type="checkbox"
              checked={allChecked}
              onChange={(event) => onToggleAll?.(event.target.checked)}
            />
            全选本页（已选 {checked.length} 条）
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(['accept', 'mute', 'defer'] as BatchDecision[]).map((decision) => (
              <button
                key={decision}
                type="button"
                disabled={busy || checked.length === 0}
                className="rounded border border-slate-300 bg-white px-2 py-1 disabled:opacity-40"
                onClick={() => {
                  const next = batchConfirmTransition(confirming, { type: 'button', decision });
                  setConfirming(next.confirming);
                  if (next.run) onBatch?.(decision);
                }}
              >
                {confirming === decision ? `确认「${BATCH_DECISION_LABEL[decision]}」？` : BATCH_DECISION_LABEL[decision]}
              </button>
            ))}
          </div>
          {confirming !== null && (
            <p className="text-[11px] text-slate-500">再点一次刚才的按钮执行；点击别处、调整勾选或按 Esc 自动取消确认。</p>
          )}
        </div>
      )}

      <div className="mt-3 space-y-2">
        {issues.length === 0 && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3">
            <p className="text-sm font-medium text-emerald-800">没有待处理问题。当前工作区一切就绪！</p>
            <p className="mt-1 text-xs text-emerald-700">
              问题已清零，可以继续往 sources/ 添加笔记，或打开 Wiki 页面阅读编译结果。
            </p>
          </div>
        )}
        {issues.map((issue, index) => (
          <div
            key={issue.id}
            className={`rounded border ${styles[issue.severity]} ${activeIndex === index ? 'ring-2 ring-slate-500' : ''}`}
          >
            <div className="flex items-start gap-2 p-3">
              {batchEnabled && (
                <input
                  type="checkbox"
                  className="mt-0.5"
                  aria-label={`选择：${issue.message}`}
                  checked={checked.includes(issue.id)}
                  onChange={() => onToggle?.(issue.id)}
                />
              )}
              <button type="button" onClick={() => onSelect(issue)} className="min-w-0 flex-1 text-left">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium">{labels[issue.severity]} · {issueKindLabel(issue.ruleId)}</span>
                  <span className="shrink-0" title={issueLocationTitle(issue.pageKey, issue.blockKey, issue.line)}>
                    {issueLocationText(issue.pageKey, issue.blockKey, issue.line)}
                  </span>
                </div>
                <p className="mt-1 text-sm">{issue.message}</p>
                {(() => {
                  const evidence = visibleEvidence(issue);
                  if (!evidence) return null;
                  return (
                    <p className="mt-1 break-words rounded bg-white/60 px-1.5 py-1 text-xs font-mono">
                      {evidence.text}
                    </p>
                  );
                })()}
                <p className="mt-1 text-xs opacity-80">{issue.hint}</p>
              </button>
            </div>
          </div>
        ))}
      </div>
      {issues.length > 0 && (
        <p className="mt-3 text-[11px] text-slate-400">快捷键：j / ↓ 下一条，k / ↑ 上一条，x 勾选，Enter 打开详情。</p>
      )}
    </section>
  );
}
