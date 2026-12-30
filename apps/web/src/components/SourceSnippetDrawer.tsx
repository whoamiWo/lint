import { useEffect } from 'react';
import type { SourceSnippetView } from '../api';

export interface SourceSnippetState {
  sourcePath: string;
  line?: number;
  loading: boolean;
  opening?: boolean;
  snippet?: SourceSnippetView;
  error?: string;
}

/**
 * 界面内的来源片段抽屉：点击来源后直接显示目标行附近的内容并高亮，
 * 同时保留「用系统编辑器打开」的出口，普通用户无需配置 LINTWIKI_EDITOR。
 */
export function SourceSnippetDrawer({
  state,
  onClose,
  onOpenExternal,
}: {
  state: SourceSnippetState;
  onClose: () => void;
  onOpenExternal: () => void;
}) {
  const label = state.line !== undefined ? `${state.sourcePath}:${state.line}` : state.sourcePath;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <aside
      role="dialog"
      aria-label="来源片段"
      className="fixed inset-y-0 right-0 z-30 flex w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-xl"
    >
      <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">来源片段</h2>
          <p className="mt-1 break-all text-xs text-slate-500" title={label}>
            {label}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            disabled={state.loading || state.opening}
            onClick={onOpenExternal}
          >
            {state.opening ? '正在打开…' : '用系统编辑器打开'}
          </button>
          <button
            type="button"
            className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
            title="关闭抽屉（Esc）"
            onClick={onClose}
          >
            关闭
          </button>
        </div>
      </header>
      <div className="flex-1 overflow-auto p-4">
        {state.loading ? (
          <p className="text-sm text-slate-500">正在读取来源…</p>
        ) : state.error ? (
          <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p>{state.error}</p>
            <p className="mt-1 text-xs">可以点击「用系统编辑器打开」在外部查看，或检查来源文件是否仍存在。</p>
          </div>
        ) : state.snippet ? (
          <>
            <p className="mb-2 text-xs text-slate-500">
              第 {state.snippet.startLine}–{state.snippet.endLine} 行，共 {state.snippet.totalLines} 行
            </p>
            <ol className="overflow-x-auto rounded border border-slate-200 bg-slate-50 py-2 font-mono text-xs leading-5 text-slate-800">
              {state.snippet.lines.map((line) => (
                <li
                  key={line.number}
                  className={`flex gap-3 px-3 ${line.current ? 'bg-amber-100 font-semibold' : ''}`}
                  aria-current={line.current ? 'true' : undefined}
                >
                  <span className="w-10 shrink-0 select-none text-right text-slate-400">{line.number}</span>
                  <span className="whitespace-pre">{line.text || ' '}</span>
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </div>
    </aside>
  );
}
