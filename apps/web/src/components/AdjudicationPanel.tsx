import { useState } from 'react';
import type { IssueView } from './IssueList';
import { DECISION_LABELS, canSubmitDecision, emptyDecisionDraft, type DecisionValue } from '../adjudication-view';
import { issueLocationText, issueLocationTitle } from '../block-labels';

const DECISIONS = (Object.keys(DECISION_LABELS) as DecisionValue[]).map((value) => ({
  value,
  label: DECISION_LABELS[value],
}));

export function AdjudicationPanel({
  issue,
  busy,
  onSubmit,
  onClose,
}: {
  issue: IssueView;
  busy: boolean;
  onSubmit: (decision: string, note: string) => void;
  onClose: () => void;
}) {
  // 初值为空：必须显式选择，避免「没点就保存」写进一条永不生效的 defer 事件。
  const [draft, setDraft] = useState(emptyDecisionDraft);

  return (
    <aside className="rounded-lg border border-slate-300 p-4">
      <div className="flex items-start justify-between">
        <h2 className="text-sm font-semibold">处理这条问题</h2>
        <button type="button" className="text-xs text-slate-500" onClick={onClose}>
          关闭
        </button>
      </div>

      <p className="mt-2 text-sm">{issue.message}</p>
      <p className="mt-1 text-xs text-slate-600">建议：{issue.hint}</p>
      <pre className="mt-2 overflow-auto rounded bg-slate-50 p-2 text-[11px]">{issue.evidence}</pre>
      <p className="mt-2 text-xs text-slate-500" title={issueLocationTitle(issue.pageKey, issue.blockKey, issue.line)}>
        位置：{issueLocationText(issue.pageKey, issue.blockKey, issue.line)}
      </p>

      <div className="mt-3 space-y-1">
        {DECISIONS.map((item) => (
          <label key={item.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="decision"
              value={item.value}
              checked={draft.decision === item.value}
              onChange={() => setDraft((current) => ({ ...current, decision: item.value }))}
            />
            {item.label}
          </label>
        ))}
      </div>

      <textarea
        className="mt-3 w-full rounded border border-slate-300 p-2 text-xs"
        rows={2}
        placeholder="备注（可选）"
        value={draft.note}
        onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))}
      />

      <button
        type="button"
        className="mt-3 w-full rounded bg-slate-900 px-3 py-1.5 text-xs text-white disabled:opacity-40"
        disabled={busy || !canSubmitDecision(draft)}
        onClick={() => {
          if (draft.decision === null) return;
          onSubmit(draft.decision, draft.note);
        }}
      >
        {busy ? '正在保存…' : '保存处理结果'}
      </button>
    </aside>
  );
}
