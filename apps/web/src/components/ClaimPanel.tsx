import type { ClaimView } from '../api';

const STATUS_LABEL: Record<ClaimView['status'], string> = {
  candidate: '待裁决',
  accepted: '已接受',
  rejected: '已驳回',
};

const STATUS_STYLE: Record<ClaimView['status'], string> = {
  candidate: 'bg-amber-50 text-amber-800 border-amber-200',
  accepted: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  rejected: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function ClaimPanel({
  claims,
  onDecide,
  busy = false,
}: {
  claims: ClaimView[];
  onDecide: (claimKey: string, decision: 'accept' | 'reject') => void;
  busy?: boolean;
}) {
  if (claims.length === 0) {
    return (
      <section className="rounded-lg border border-slate-200 p-4 text-xs text-slate-600">
        <h2 className="text-sm font-semibold text-slate-800">候选结论</h2>
        <p className="mt-2">
          还没有候选结论。在命令行运行 <code className="rounded bg-slate-100 px-1">lintwiki extract --source &lt;文件&gt; --persist</code> 生成候选。
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-800">候选结论</h2>
        <span className="text-xs text-slate-500">
          待裁决 {claims.filter((claim) => claim.status === 'candidate').length} 条
        </span>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">
        接受后会出现在页面 entries 区块；驳回后不再出现。裁决记录写入 JSONL，删除索引也不会丢失。
      </p>
      <ul className="mt-3 space-y-2">
        {claims.map((claim) => (
          <li key={claim.claimKey} className={`rounded border p-2 text-xs ${STATUS_STYLE[claim.status]}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words">{claim.text}</p>
                <p className="mt-1 text-[11px] opacity-80">
                  {claim.pageKey} · 来源 {claim.sourcePath}:{claim.startLine} · {claim.provider}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="rounded px-1.5 py-0.5 text-[11px]">{STATUS_LABEL[claim.status]}</span>
                {claim.status === 'candidate' && (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] text-white"
                      disabled={busy}
                      onClick={() => onDecide(claim.claimKey, 'accept')}
                    >
                      接受
                    </button>
                    <button
                      type="button"
                      className="rounded bg-slate-600 px-2 py-0.5 text-[11px] text-white"
                      disabled={busy}
                      onClick={() => onDecide(claim.claimKey, 'reject')}
                    >
                      驳回
                    </button>
                  </div>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
