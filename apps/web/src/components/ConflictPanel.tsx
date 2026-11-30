import type { ConflictView } from '../api';

export function ConflictPanel({
  conflicts,
  busy,
  onResolve,
}: {
  conflicts: ConflictView[];
  busy: boolean;
  onResolve: (conflictKey: string, winnerClaimKey: string) => void;
}) {
  if (conflicts.length === 0) return null;

  return (
    <section className="rounded-lg border border-amber-300 bg-amber-50 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-amber-900">需要裁决的矛盾结论</h2>
        <span className="text-xs text-amber-800">{conflicts.length} 组</span>
      </div>
      <p className="mt-1 text-[11px] text-amber-800">
        LintWiki 不会自动替你决定。选定一条为准后，其余相反结论会被驳回，下一次应用时只有胜方进入页面。
      </p>

      <ul className="mt-3 space-y-3">
        {conflicts.map((conflict) => (
          <li key={conflict.conflictKey} className="rounded border border-amber-200 bg-white p-3">
            <p className="text-xs font-medium text-slate-800">
              {conflict.subject} · {conflict.predicate}
              <span className="ml-2 font-normal text-slate-500">页面 {conflict.pageKey}</span>
            </p>
            <ul className="mt-2 space-y-1.5">
              {conflict.claims.map((claim) => (
                <li key={claim.claimKey} className="rounded bg-slate-50 p-2 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-slate-800">{claim.text}</p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        来源 {claim.sourcePath}:{claim.startLine} · {claim.provider}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      className="shrink-0 rounded bg-amber-600 px-2 py-1 text-[11px] text-white disabled:opacity-40"
                      onClick={() => onResolve(conflict.conflictKey, claim.claimKey)}
                    >
                      以这条为准
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
