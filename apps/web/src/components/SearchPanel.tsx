import { useEffect, useRef, useState } from 'react';
import type { SearchHit } from '../api';
import { describeFailure } from '../error-phase';
import { highlightTerms } from '../search-tokenize';
import { HighlightText } from './HighlightText';

export const SEARCH_DEBOUNCE_MS = 350;
export const SEARCH_HISTORY_KEY = 'lintwiki.searchHistory';

/** 搜索历史去重并置顶，最多保留 limit 条。 */
export function pushRecentQuery(history: readonly string[], query: string, limit = 6): string[] {
  const value = query.trim();
  if (!value) return [...history].slice(0, limit);
  return [value, ...history.filter((item) => item !== value)].slice(0, limit);
}

/** 无结果时给出可执行建议：服务端已自动降级 OR/前缀，提示换更短或更口语的关键词。 */
export function emptySearchAdvice(query: string): string {
  const terms = highlightTerms(query);
  return terms.length >= 2
    ? '已自动尝试分词与宽松匹配仍无结果。可以试试只留一个核心词，或减少修饰词。'
    : '可以试试更短的关键词，或换用笔记里出现过的原词。';
}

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
  const [history, setHistory] = useState<string[]>(() => {
    try {
      const raw = globalThis.localStorage?.getItem(SEARCH_HISTORY_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string').slice(0, 6) : [];
    } catch {
      return [];
    }
  });
  // 只认最后一次请求的结果：慢的旧请求返回时不能覆盖新结果。
  const requestId = useRef(0);
  // 点历史词/按钮主动触发搜索时，不让随后的 query 变化再排一次防抖重复请求。
  const skipNextDebounce = useRef(false);

  function remember(value: string) {
    setHistory((previous) => {
      const next = pushRecentQuery(previous, value);
      try {
        globalThis.localStorage?.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // 隐私模式下 localStorage 不可写时静默降级为内存历史。
      }
      return next;
    });
  }

  async function submit(nextQuery?: string) {
    const value = (nextQuery ?? query).trim();
    if (nextQuery !== undefined) {
      skipNextDebounce.current = true;
      setQuery(value);
    }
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
      remember(value);
    } catch (error) {
      if (id !== requestId.current) return;
      setHits([]);
      setSearched(true);
      setSearchedQuery(value);
      setFailure(describeFailure(error).message);
    }
  }

  // 输入防抖：停顿 350ms 自动搜索；清空输入立即清空结果。
  useEffect(() => {
    if (skipNextDebounce.current) {
      skipNextDebounce.current = false;
      return;
    }
    const value = query.trim();
    if (!value) {
      requestId.current += 1;
      setHits([]);
      setSearched(false);
      setFailure(null);
      return;
    }
    const timer = setTimeout(() => void submit(value), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // submit 只读取 value 与 onSearch，不把 submit 放进依赖避免每次渲染重排定时器。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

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

      {history.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
          <span>最近搜索：</span>
          {history.map((item) => (
            <button
              key={item}
              type="button"
              className="rounded bg-slate-100 px-2 py-0.5 text-slate-700 hover:bg-slate-200"
              onClick={() => void submit(item)}
            >
              {item}
            </button>
          ))}
        </div>
      )}

      {failure && <p className="mt-2 text-xs text-red-700">{failure}</p>}

      {searched && (
        <div className="mt-3">
          {hits.length === 0 ? (
            <div className="text-xs text-slate-500">
              <p>没有找到匹配页面。</p>
              <p className="mt-1">{emptySearchAdvice(searchedQuery)}</p>
            </div>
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
