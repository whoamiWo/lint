import { useState } from 'react';
import type { IssueView } from './IssueList';

const DECISIONS = [
  { value: 'accept', label: '确认这条结论' },
  { value: 'reject', label: '驳回这条结论' },
  { value: 'merge', label: '与已有内容合并' },
  { value: 'defer', label: '暂缓处理' },
  { value: 'mute', label: '不再提示' },
];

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
  const [decision, setDecision] = useState('defer');
  const [note, setNote] = useState('');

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
      <p className="mt-2 text-xs text-slate-500">
        位置：{issue.pageKey}
        {issue.blockKey ? ` · ${issue.blockKey}` : ''}:{issue.line}
      </p>

      <div className="mt-3 space-y-1">
        {DECISIONS.map((item) => (
          <label key={item.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="decision"
              value={item.value}
              checked={decision === item.value}
              onChange={() => setDecision(item.value)}
            />
            {item.label}
          </label>
        ))}
      </div>

      <textarea
        className="mt-3 w-full rounded border border-slate-300 p-2 text-xs"
        rows={2}
        placeholder="备注（可选）"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />

      <button
        type="button"
        className="mt-3 w-full rounded bg-slate-900 px-3 py-1.5 text-xs text-white disabled:opacity-40"
        disabled={busy}
        onClick={() => onSubmit(decision, note)}
      >
        {busy ? '正在保存…' : '保存处理结果'}
      </button>
    </aside>
  );
}
