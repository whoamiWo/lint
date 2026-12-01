export interface RecoveryFileView {
  path: string;
  state: string;
  action: string;
}

export interface RecoveryReportView {
  runId: string;
  status: string;
  files: RecoveryFileView[];
  blockers: string[];
}

const STATUS_LABEL: Record<string, string> = {
  completed: '已完成，无需处理',
  recoverable: '可以安全恢复',
  not_applied: '文件尚未写入，请重新预览',
  failed_unsafe: '需要人工处理',
  'missing-journal': '找不到记录',
  'corrupt-journal': '记录文件已损坏',
};

const STYLES: Record<string, string> = {
  completed: 'border-slate-200 bg-slate-50 text-slate-700',
  recoverable: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  not_applied: 'border-amber-200 bg-amber-50 text-amber-800',
  failed_unsafe: 'border-red-200 bg-red-50 text-red-800',
  'missing-journal': 'border-slate-200 bg-slate-50 text-slate-600',
  'corrupt-journal': 'border-red-200 bg-red-50 text-red-800',
};

export function RecoveryPanel({
  reports,
  busy,
  onRecover,
}: {
  reports: RecoveryReportView[];
  busy: boolean;
  onRecover: (runId: string) => void;
}) {
  if (reports.length === 0) {
    return (
      <section className="rounded-lg border border-slate-200 p-4">
        <h2 className="text-sm font-semibold">恢复记录</h2>
        <p className="mt-2 text-sm text-slate-500">没有待恢复记录。</p>
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <h2 className="text-sm font-semibold">恢复记录</h2>
      <div className="mt-3 space-y-2">
        {reports.map((report) => (
          <article key={report.runId} className={`rounded border p-3 ${STYLES[report.status] ?? STYLES['missing-journal']}`}>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{STATUS_LABEL[report.status] ?? report.status}</span>
              <span className="opacity-70">{report.runId.slice(0, 8)}</span>
            </div>
            {report.files.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs">
                {report.files.map((file) => (
                  <li key={file.path}>{file.path}：{file.state}</li>
                ))}
              </ul>
            )}
            {report.blockers.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs opacity-80">
                {report.blockers.map((blocker) => <li key={blocker}>阻塞：{blocker}</li>)}
              </ul>
            )}
            {report.status === 'recoverable' && (
              <button
                type="button"
                className="mt-2 rounded bg-slate-900 px-3 py-1 text-xs text-white disabled:opacity-40"
                disabled={busy}
                onClick={() => onRecover(report.runId)}
              >
                重建索引并重跑检查
              </button>
            )}
          </article>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">恢复不会修改你的 Markdown，只重建索引并重跑检查。</p>
    </section>
  );
}
