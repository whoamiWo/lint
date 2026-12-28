import { useState } from 'react';
import { diagnosticHints, runModeLabel, runStatusLabel, runSummaryText, type RecentRunView } from '../diagnostics';

export function DiagnosticsPanel({
  status,
  undoAvailable,
  recoveryCount,
}: {
  status: Record<string, unknown>;
  undoAvailable: boolean;
  recoveryCount: number;
}) {
  const [open, setOpen] = useState(false);
  const totals = (status.totals ?? {}) as Record<string, unknown>;
  const recentRuns = Array.isArray(status.recentRuns) ? (status.recentRuns as RecentRunView[]) : [];
  const hints = diagnosticHints({ totals, recentRuns, undoAvailable, recoveryCount });

  return (
    <section className="rounded-lg border border-slate-200 p-3 text-xs">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-700">运行诊断与自检</h2>
        <button type="button" className="text-slate-500 hover:underline" onClick={() => setOpen((value) => !value)}>
          {open ? '收起' : '展开'}
        </button>
      </div>
      <p className="mt-1 text-slate-500">
        来源 {String(totals.sources ?? 0)} 个 · 页面 {String(totals.pages ?? 0)} 篇 ·
        静默问题 {String(totals.muted ?? 0)} 条 · 已解决 {String(totals.resolved ?? 0)} 条
      </p>
      {open && (
        <div className="mt-3 space-y-3">
          <ul className="list-disc space-y-1 pl-4 text-slate-600">
            {hints.map((hint) => <li key={hint}>{hint}</li>)}
          </ul>
          <div>
            <p className="font-medium text-slate-700">最近运行记录</p>
            {recentRuns.length === 0 ? (
              <p className="mt-1 text-slate-500">还没有运行记录。</p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100 rounded border border-slate-100">
                {recentRuns.slice(0, 5).map((run) => (
                  <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5">
                    <span>
                      {runModeLabel(run.mode, run.summary)} · {runStatusLabel(run.status)}
                      {runSummaryText(run) ? `（${runSummaryText(run)}）` : ''}
                    </span>
                    <span className="text-slate-400">{new Date(run.startedAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
