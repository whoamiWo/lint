import { describePendingChanges, hasPendingSourceChanges, type SourceChanges } from '../source-watch';

/**
 * 自动发现来源变化后的提示条：只提示并提供「预览变更」入口，
 * 绝不自动预览或写入，用户始终保留确认权。
 */
export function SourceChangeBanner({
  changes,
  busy,
  onPreview,
}: {
  changes: SourceChanges;
  busy: boolean;
  onPreview: () => void;
}) {
  if (!hasPendingSourceChanges(changes)) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900"
    >
      <p className="text-xs">{describePendingChanges(changes)}</p>
      <button
        type="button"
        className="rounded border border-sky-300 bg-white px-2 py-0.5 text-xs text-sky-900 hover:bg-sky-100 disabled:opacity-40"
        disabled={busy}
        onClick={onPreview}
      >
        预览变更
      </button>
    </div>
  );
}
