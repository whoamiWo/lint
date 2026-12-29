import { useState } from 'react';
import { runTimelineEntries, type RunView } from '../run-history';

export function RecentOperations({
  runs,
  onOpenPage,
}: {
  runs?: RunView[];
  onOpenPage: (pageKey: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const entries = runTimelineEntries(runs, new Date());
  if (entries.length === 0) return null;

  return (
    <section className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
      <button
        type="button"
        className="flex w-full items-center justify-between text-left text-slate-700 hover:text-slate-900"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>最近操作（{entries.length} 条）</span>
        <span className="text-slate-400">{open ? '收起' : '展开'}</span>
      </button>
      {open && (
        <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100 pt-1">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span className="text-slate-700">
                {entry.action} · <span className={entry.failed ? 'text-red-600' : 'text-slate-500'}>{entry.outcome}</span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {entry.pages.map((pageKey) => (
                  <button
                    key={pageKey}
                    type="button"
                    className="rounded bg-slate-100 px-2 py-0.5 text-emerald-800 hover:bg-emerald-50"
                    onClick={() => onOpenPage(pageKey)}
                  >
                    打开 {pageKey}
                  </button>
                ))}
                <span className="text-slate-400">{entry.ago}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
