import { useRef, useState } from 'react';
import type { SearchHit } from '../api';
import { describeFailure } from '../error-phase';
import { highlightTerms } from '../search-tokenize';
import { HighlightText } from './HighlightText';

/** 高亮词与 MATCH 查询用同一套清洗：原词带引号/星号时在正文里并不存在，高亮会全部落空。 */
export function queryNeedles(query: string): string[] {
  return highlightTerms(query);
}

export function SearchPanel({
  busy,
  onSearch,
  onOpen,
}: {
  busy: boolean;
  onSearch: (query: string) => Promise<SearchHit[]>;
  onOpen: (pageKey: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searched, setSearched] = useState(false);
  /** 产生当前 hits 的那个查询词：输入框继续编辑时高亮不能跟着变，否则与摘要里的词错位。 */
  const [searchedQuery, setSearchedQuery] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  // 只认最后一次请求的结果：慢的旧请求返回时不能覆盖新结果。
  const requestId = useRef(0);

  async function submit() {
    const value = query.trim();
    const id = requestId.current + 1;
    requestId.current = id;
    if (!value) {
      setHits([]);
      setSearched(false);
      setFailure(null);
      return;
    }
    try {
      const result = await onSearch(value);
      if (id !== requestId.current) return;
      setHits(result);
      setSearched(true);
      setSearchedQuery(value);
      setFailure(null);
    } catch (error) {
      if (id !== requestId.current) return;
      setHits([]);
      setSearched(true);
      setSearchedQuery(value);
      setFailure(describeFailure(error).message);
    }
  }

  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <div className="flex gap-2">
        <input
          className="min-w-0 flex-1 rounded border border-slate-300 px-3 py-2 text-sm"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
          }}
          placeholder="搜索 Wiki，例如：缓存、Redis、过期"
          aria-label="搜索 Wiki"
        />
        <button
          type="button"
          className="rounded bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-40"
          disabled={busy || query.trim().length === 0}
          onClick={() => void submit()}
        >
          搜索
        </button>
      </div>

      {failure && <p className="mt-2 text-xs text-red-700">{failure}</p>}

      {searched && (
        <div className="mt-3">
          {hits.length === 0 ? (
            <p className="text-xs text-slate-500">没有找到匹配页面。</p>
          ) : (
            <ul className="space-y-2">
              {hits.map((hit) => (
                <li key={hit.pageKey} className="rounded bg-slate-50 p-2">
                  <button
                    type="button"
                    className="text-left text-xs font-medium text-slate-800 hover:underline"
                    onClick={() => onOpen(hit.pageKey)}
                  >
                    {hit.pageKey} · {hit.path}
                    {hit.titleMatch ? (
                      <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700">标题命中</span>
                    ) : null}
                  </button>
                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                    <HighlightText text={hit.snippet} needles={queryNeedles(searchedQuery)} />
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
