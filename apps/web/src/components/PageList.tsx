import { useState } from 'react';
import type { PageSummary } from '../api';
import { groupPages } from '../page-nav';

export function PageList({
  pages,
  activePageKey,
  onSelect,
}: {
  pages: PageSummary[];
  activePageKey?: string;
  onSelect: (pageKey: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const groups = groupPages(pages, filter);

  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">页面（{pages.length}）</h2>
      </div>
      {pages.length > 6 && (
        <input
          className="mt-2 w-full rounded border border-slate-200 px-2 py-1 text-xs"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="筛选页面名称"
          aria-label="筛选页面名称"
        />
      )}
      {pages.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">还没有 Wiki 页面。预览并应用变更后会列在这里。</p>
      ) : groups.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">没有名称匹配的页面。</p>
      ) : (
        <div className="mt-2 max-h-96 space-y-2 overflow-auto">
          {groups.map((group) => (
            <div key={group.directory || '__root__'}>
              {group.directory !== '' && <p className="text-[11px] font-medium text-slate-400">{group.label}</p>}
              <ul className="mt-0.5 space-y-0.5">
                {group.pages.map((item) => {
                  const shortName = item.pageKey.includes('/') ? item.pageKey.slice(item.pageKey.lastIndexOf('/') + 1) : item.pageKey;
                  const active = item.pageKey === activePageKey;
                  return (
                    <li key={item.pageKey}>
                      <button
                        type="button"
                        onClick={() => onSelect(item.pageKey)}
                        className={`block w-full truncate rounded px-2 py-1 text-left text-xs ${
                          active ? 'bg-slate-900 font-medium text-white' : 'text-slate-700 hover:bg-slate-100'
                        }`}
                        title={item.pageKey}
                      >
                        {shortName}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
