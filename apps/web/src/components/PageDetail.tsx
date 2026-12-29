import { useMemo, useState } from 'react';
import { extractTocFromBlocks, parseMarkdownBlocks } from '../markdown-view';
import { groupLinks } from '../page-extras';
import { blockKeyLabel } from '../block-labels';
import { MarkdownView } from './MarkdownView';

export interface BlockView {
  key: string;
  startLine: number;
  endLine: number;
  provenance?: {
    provider: string;
    model: string | null;
    generatedAt: string;
    estimatedCostUsd: number;
  } | null;
}

export interface PageIssueView {
  id: string;
  ruleId: string;
  severity: string;
  line: number;
  blockKey: string | null;
  message: string;
}

export interface PageView {
  pageKey: string;
  path: string;
  content: string;
  blocks: BlockView[];
  links: Array<{ kind: string; target: string; line: number }>;
  sources: Array<{ path: string; title: string | null }>;
  claims?: Array<{ text: string; sourcePath: string; startLine: number }>;
  /** 该页当前的问题；接口一直返回，详情页现在直接列出来。 */
  issues?: PageIssueView[];
}

export interface LinkGraphView {
  nodes: Array<{ pageKey: string; path: string; inDegree: number; outDegree: number }>;
  edges: Array<{ from: string; to: string }>;
}

export function PageDetail({
  page,
  onClose,
  onOpenSources,
  onOpenSource,
  graph,
  onOpenPage,
  knownPageKeys,
}: {
  page: PageView;
  onClose: () => void;
  onOpenSources?: () => void;
  onOpenSource?: (sourcePath: string, line?: number) => void;
  graph?: LinkGraphView | null;
  onOpenPage?: (pageKey: string) => void;
  knownPageKeys?: string[];
}) {
  const [showRaw, setShowRaw] = useState(false);
  const toc = useMemo(
    () => extractTocFromBlocks(parseMarkdownBlocks(page.content, { fromPageKey: page.pageKey, knownPageKeys: knownPageKeys ?? [] })),
    [page.content, page.pageKey, knownPageKeys],
  );
  const outgoing = graph ? [...new Set(graph.edges.filter((e) => e.from === page.pageKey).map((e) => e.to))] : [];
  const incoming = graph ? [...new Set(graph.edges.filter((e) => e.to === page.pageKey).map((e) => e.from))] : [];
  return (
    <section className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-sm font-semibold">{page.pageKey}</h2>
          <p className="text-xs text-slate-500">{page.path}</p>
        </div>
        <div className="flex items-center gap-2">
          {onOpenSources && (
            <button type="button" className="text-xs text-slate-500 hover:underline" onClick={onOpenSources}>
              打开来源目录
            </button>
          )}
          <button type="button" className="text-xs text-slate-500" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>

      <div className="mt-3 grid gap-3 text-xs text-slate-600 sm:grid-cols-2">
        <div>
          <h3 className="font-medium text-slate-700">自动生成区域</h3>
          <ul className="mt-1 space-y-2">
            {page.blocks.length === 0 && <li className="text-amber-700">没有自动生成区域</li>}
            {page.blocks.map((block) => (
              <li key={block.key} className="rounded bg-slate-50 p-2">
                <div title={block.key}>{blockKeyLabel(block.key)}区块 · 第 {block.startLine}–{block.endLine} 行</div>
                {block.provenance && (
                  <div className="mt-1 text-[11px] text-slate-500">
                    生成方式：{block.provenance.provider}
                    {block.provenance.model ? ` · ${block.provenance.model}` : ''}
                    {' · '}{new Date(block.provenance.generatedAt).toLocaleString()}
                    {' · 成本 '}{block.provenance.estimatedCostUsd === 0 ? '0' : `$${block.provenance.estimatedCostUsd.toFixed(4)}`}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="font-medium text-slate-700">来源</h3>
          <ul className="mt-1 space-y-1">
            {page.sources.length === 0 && <li className="text-slate-500">未记录来源</li>}
            {page.sources.map((source) => (
              <li key={source.path}>
                {onOpenSource ? (
                  <button
                    type="button"
                    className="text-left text-emerald-700 hover:underline"
                    onClick={() => onOpenSource(source.path)}
                    title="在编辑器中打开这篇来源"
                  >
                    {source.title ?? source.path}
                  </button>
                ) : (
                  source.title ?? source.path
                )}
                {onOpenSource && <span className="ml-1 break-all text-[11px] text-slate-400">{source.path}</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {page.claims && page.claims.length > 0 && (
        <div className="mt-3 rounded border border-slate-200 p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium text-slate-700">可追溯条目</h3>
            {onOpenSources && (
              <button type="button" className="text-[11px] text-slate-500 hover:underline" onClick={onOpenSources}>
                在来源目录中查看
              </button>
            )}
          </div>
          <ul className="mt-2 space-y-1 text-xs text-slate-600">
            {page.claims.map((claim, index) => (
              <li key={`${claim.sourcePath}:${claim.startLine}:${index}`}>
                {claim.text}{' '}
                {onOpenSource ? (
                  <button
                    type="button"
                    className="text-emerald-700 hover:underline"
                    onClick={() => onOpenSource(claim.sourcePath, claim.startLine)}
                  >
                    （来源：{claim.sourcePath}:{claim.startLine}）
                  </button>
                ) : (
                  <span>（来源：{claim.sourcePath}:{claim.startLine}）</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {page.issues && page.issues.length > 0 && (
        <div className="mt-3 rounded border border-amber-200 bg-amber-50 p-3">
          <h3 className="text-xs font-medium text-amber-900">这一页需要处理的问题</h3>
          <ul className="mt-2 space-y-1 text-xs text-amber-900">
            {page.issues.map((issue) => (
              <li key={issue.id}>
                第 {issue.line} 行{issue.blockKey ? ` · ${blockKeyLabel(issue.blockKey)}区块` : ''}：{issue.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(() => {
        const grouped = groupLinks(page.links);
        if (grouped.internal.length === 0 && grouped.external.length === 0) return null;
        return (
          <div className="mt-3 rounded border border-slate-200 p-3 text-xs">
            <h3 className="font-medium text-slate-700">
              链接{grouped.anchors > 0 ? `（另有 ${grouped.anchors} 处页内跳转）` : ''}
            </h3>
            {grouped.internal.length > 0 && (
              <ul className="mt-2 space-y-1 text-slate-600">
                {grouped.internal.map((link) => (
                  <li key={`${link.kind}:${link.target}:${link.line}`}>
                    第 {link.line} 行 → {link.target}
                  </li>
                ))}
              </ul>
            )}
            {grouped.external.length > 0 && (
              <ul className="mt-2 space-y-1 break-all text-slate-500">
                {grouped.external.map((link) => (
                  <li key={`ext:${link.target}:${link.line}`}>第 {link.line} 行 → {link.target}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })()}

      {graph && (
        <div className="mt-3 rounded bg-slate-50 p-2 text-xs text-slate-600">
          <h3 className="font-medium text-slate-700">页面关联（链接图谱）</h3>
          <p className="mt-1">链出 {outgoing.length} 个 · 被引用 {incoming.length} 个</p>
          {incoming.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              反向链接：
              {incoming.map((key) => (
                <button
                  key={`in:${key}`}
                  type="button"
                  className="rounded bg-white px-2 py-0.5 text-blue-700 hover:underline"
                  onClick={() => onOpenPage?.(key)}
                >
                  {key}
                </button>
              ))}
            </div>
          )}
          {outgoing.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              链向：
              {outgoing.map((key) => (
                <button
                  key={`out:${key}`}
                  type="button"
                  className="rounded bg-white px-2 py-0.5 text-blue-700 hover:underline"
                  onClick={() => onOpenPage?.(key)}
                >
                  {key}
                </button>
              ))}
            </div>
          )}
          {incoming.length === 0 && outgoing.length === 0 && <p className="mt-1 text-slate-500">暂无与其他 Wiki 页面的内部链接。</p>}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between">
        <h3 className="text-xs font-medium text-slate-700">页面正文</h3>
        <button
          type="button"
          className="text-[11px] text-slate-500 hover:underline"
          onClick={() => setShowRaw((value) => !value)}
        >
          {showRaw ? '返回渲染视图' : '查看原文'}
        </button>
      </div>
      {showRaw ? (
        <pre className="mt-2 max-h-96 overflow-auto rounded bg-slate-50 p-3 text-[11px] leading-relaxed">
          {page.content}
        </pre>
      ) : (
        <div className="mt-2 max-h-96 overflow-auto rounded border border-slate-100 bg-white p-3">
          {toc.length >= 2 && (
            <nav aria-label="页面目录" className="mb-3 rounded bg-slate-50 px-3 py-2 text-[11px]">
              <p className="mb-1 font-medium text-slate-600">页面目录</p>
              <ul className="space-y-0.5">
                {toc.map((item) => (
                  <li key={item.id} style={{ paddingLeft: `${(item.level - 1) * 12}px` }}>
                    <button
                      type="button"
                      className="text-left text-blue-700 hover:underline"
                      onClick={() => {
                        const el = typeof document !== 'undefined' ? document.getElementById(item.id) : null;
                        el?.scrollIntoView({ block: 'nearest' });
                      }}
                    >
                      {item.text}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <MarkdownView
            content={page.content}
            pageKey={page.pageKey}
            knownPageKeys={knownPageKeys ?? []}
            {...(onOpenPage ? { onOpenPage } : {})}
          />
        </div>
      )}
    </section>
  );
}
