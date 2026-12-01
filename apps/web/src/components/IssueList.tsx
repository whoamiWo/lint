import { visibleEvidence } from '../issue-evidence';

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

export function IssueList({ issues, onSelect }: { issues: IssueView[]; onSelect: (issue: IssueView) => void }) {
  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <h2 className="text-sm font-semibold">待处理问题</h2>
      <div className="mt-3 space-y-2">
        {issues.length === 0 && <p className="text-sm text-slate-500">没有待处理问题。</p>}
        {issues.map((issue) => (
          <button
            type="button"
            key={issue.id}
            onClick={() => onSelect(issue)}
            className={`block w-full rounded border p-3 text-left ${styles[issue.severity]}`}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{labels[issue.severity]} · {issue.ruleId}</span>
              <span>{issue.pageKey}{issue.blockKey ? ` · ${issue.blockKey}` : ''}:{issue.line}</span>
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
        ))}
      </div>
    </section>
  );
}
