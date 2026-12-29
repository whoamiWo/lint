import { describeLastRun, type RunView } from '../run-history';
import { summarizeTotals, type TotalsView } from '../page-extras';

export interface StatusSummary {
  workspace?: string;
  provider?: string;
  needsInit?: boolean;
  versions?: { app?: string; node?: string; schema?: number };
  counts?: { error: number; warning: number; info: number };
  totals?: TotalsView;
  /** 最近几次运行；界面只展示最近一条，让用户知道上次操作的时间与结果。 */
  recentRuns?: RunView[];
}

export function StatusBar({
  status,
  onRefresh,
  onOpenWiki,
  onExportStatic,
  onOpenExport,
  exporting = false,
  exportNotice,
  theme = 'light',
  onToggleTheme,
}: {
  status: StatusSummary;
  onRefresh: () => void;
  onOpenWiki?: () => void;
  onExportStatic?: () => void;
  onOpenExport?: () => void;
  exporting?: boolean;
  exportNotice?: string;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
}) {
  const counts = status.counts ?? { error: 0, warning: 0, info: 0 };
  const versions = status.versions;
  const lastRun = describeLastRun(status.recentRuns, new Date());
  const scale = summarizeTotals(status.totals);

  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
      <div>
        <h1 className="text-xl font-semibold">LintWiki</h1>
        <p className="mt-1 text-xs text-slate-500">
          {status.workspace ?? '未选择工作区'} · 生成方式：{status.provider ?? '本地'}
          {scale ? ` · ${scale}` : ''}
        </p>
        {versions && (
          <p className="mt-1 text-[11px] text-slate-400">
            版本 {versions.app ?? '?'} · Node {versions.node ?? '?'} · 索引 v{versions.schema ?? '?'}
          </p>
        )}
        {lastRun && <p className="mt-1 text-[11px] text-slate-500">{lastRun}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded bg-red-50 px-2 py-1 text-red-700">需处理 {counts.error}</span>
        <span className="rounded bg-amber-50 px-2 py-1 text-amber-700">建议处理 {counts.warning}</span>
        <span className="rounded bg-slate-100 px-2 py-1 text-slate-600">提示 {counts.info}</span>
        {onOpenWiki && (
          <button type="button" className="rounded border border-slate-300 px-3 py-1" onClick={onOpenWiki}>
            打开 Wiki 目录
          </button>
        )}
        {onExportStatic && !status.needsInit && (
          <button
            type="button"
            className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
            disabled={exporting}
            onClick={onExportStatic}
          >
            {exporting ? '正在导出…' : '导出静态站点'}
          </button>
        )}
        {exportNotice && (
          <div className="w-full text-right text-xs text-emerald-800">
            <span>{exportNotice}</span>
            {onOpenExport && (
              <button type="button" className="ml-2 underline" onClick={onOpenExport}>
                打开 export 目录
              </button>
            )}
          </div>
        )}
        {onToggleTheme && (
          <button
            type="button"
            className="rounded border border-slate-300 px-3 py-1"
            aria-label={theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? '浅色模式' : '深色模式'}
          </button>
        )}
        <button type="button" className="rounded border border-slate-300 px-3 py-1" onClick={onRefresh}>
          刷新
        </button>
      </div>
    </header>
  );
}
