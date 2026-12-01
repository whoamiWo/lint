import { groupLinks } from '../page-extras';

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

export function PageDetail({
  page,
  onClose,
  onOpenSources,
}: {
  page: PageView;
  onClose: () => void;
  onOpenSources?: () => void;
}) {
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
                <div>{block.key} · 第 {block.startLine}–{block.endLine} 行</div>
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
              <li key={source.path}>{source.title ?? source.path}</li>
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
                {claim.text}（来源：{claim.sourcePath}:{claim.startLine}）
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
                第 {issue.line} 行{issue.blockKey ? ` · ${issue.blockKey}` : ''}：{issue.message}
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

      <pre className="mt-3 max-h-80 overflow-auto rounded bg-slate-50 p-3 text-[11px] leading-relaxed">
        {page.content}
      </pre>
    </section>
  );
}
