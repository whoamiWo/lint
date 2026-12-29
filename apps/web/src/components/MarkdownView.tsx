import { Fragment, useMemo, type ReactNode } from 'react';
import { parseMarkdownBlocks, type InlineNode, type MarkdownBlock } from '../markdown-view';

export interface MarkdownViewProps {
  content: string;
  pageKey: string;
  knownPageKeys: string[];
  onOpenPage?: (pageKey: string) => void;
}

interface RenderContext {
  onOpenPage?: (pageKey: string) => void;
}

function renderInline(nodes: InlineNode[], ctx: RenderContext, insideLink = false): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${node.type}:${index}`;
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.value}</Fragment>;
      case 'code':
        return (
          <code key={key} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-700">
            {node.value}
          </code>
        );
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-slate-800">
            {renderInline(node.children, ctx, insideLink)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInline(node.children, ctx, insideLink)}
          </em>
        );
      case 'del':
        return (
          <del key={key} className="text-slate-400 line-through">
            {renderInline(node.children, ctx, insideLink)}
          </del>
        );
      case 'link': {
        if (node.external) {
          return (
            <a
              key={key}
              href={node.href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-blue-700 hover:underline"
            >
              {renderInline(node.children, ctx, true)}
            </a>
          );
        }
        if (node.pageKey && !insideLink) {
          const targetKey = node.pageKey;
          return (
            <button
              key={key}
              type="button"
              className="text-blue-700 hover:underline"
              onClick={() => ctx.onOpenPage?.(targetKey)}
            >
              {renderInline(node.children, ctx, true)}
            </button>
          );
        }
        if (node.pageKey) {
          return (
            <span key={key} className="text-blue-700">
              {renderInline(node.children, ctx, true)}
            </span>
          );
        }
        return (
          <span key={key} className="border-b border-dashed border-slate-300 text-slate-400" title="这个页面还没有生成">
            {renderInline(node.children, ctx, true)}
          </span>
        );
      }
      case 'wikilink': {
        if (node.pageKey && !insideLink) {
          const targetKey = node.pageKey;
          return (
            <button
              key={key}
              type="button"
              className="text-blue-700 hover:underline"
              onClick={() => ctx.onOpenPage?.(targetKey)}
            >
              {node.label}
            </button>
          );
        }
        if (node.pageKey) {
          return (
            <span key={key} className="text-blue-700">
              {node.label}
            </span>
          );
        }
        return (
          <span key={key} className="border-b border-dashed border-slate-300 text-slate-400" title="这个页面还没有生成">
            {node.label}
          </span>
        );
      }
    }
  });
}

function renderBlock(block: MarkdownBlock, index: number, ctx: RenderContext): ReactNode {
  const key = `${block.type}:${index}`;
  switch (block.type) {
    case 'heading': {
      const level = Math.min(Math.max(block.level, 1), 6);
      const className =
        level === 1
          ? 'text-sm font-semibold text-slate-800'
          : level === 2
            ? 'text-xs font-semibold text-slate-800'
            : 'text-[11px] font-semibold text-slate-700';
      const content = renderInline(block.children, ctx);
      const headingId = `section-${index}`;
      if (level === 1) return <h1 key={key} id={headingId} className={className}>{content}</h1>;
      if (level === 2) return <h2 key={key} id={headingId} className={className}>{content}</h2>;
      if (level === 3) return <h3 key={key} id={headingId} className={className}>{content}</h3>;
      if (level === 4) return <h4 key={key} id={headingId} className={className}>{content}</h4>;
      if (level === 5) return <h5 key={key} id={headingId} className={className}>{content}</h5>;
      return <h6 key={key} id={headingId} className={className}>{content}</h6>;
    }
    case 'paragraph':
      return (
        <p key={key} className="leading-relaxed">
          {renderInline(block.children, ctx)}
        </p>
      );
    case 'code':
      return (
        <pre key={key} className="overflow-auto rounded bg-slate-50 p-3 text-[11px] leading-relaxed">
          <code>{block.value}</code>
        </pre>
      );
    case 'list': {
      const className = `space-y-1 pl-5 leading-relaxed ${block.ordered ? 'list-decimal' : 'list-disc'}`;
      const items = block.items.map((item, itemIndex) => (
        <li key={itemIndex}>{renderInline(item, ctx)}</li>
      ));
      return block.ordered ? (
        <ol key={key} className={className}>
          {items}
        </ol>
      ) : (
        <ul key={key} className={className}>
          {items}
        </ul>
      );
    }
    case 'quote':
      return (
        <blockquote key={key} className="border-l-2 border-slate-300 pl-3 text-slate-500">
          {renderInline(block.children, ctx)}
        </blockquote>
      );
    case 'table':
      return (
        <div key={key} className="overflow-auto">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr>
                {block.header.map((cell, cellIndex) => (
                  <th key={cellIndex} className="border border-slate-200 px-2 py-1 font-medium text-slate-700">
                    {renderInline(cell, ctx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="border border-slate-200 px-2 py-1">
                      {renderInline(cell, ctx)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'hr':
      return <hr key={key} className="border-slate-200" />;
  }
}

export function MarkdownView({ content, pageKey, knownPageKeys, onOpenPage }: MarkdownViewProps) {
  const blocks = useMemo(
    () => parseMarkdownBlocks(content, { fromPageKey: pageKey, knownPageKeys }),
    [content, pageKey, knownPageKeys],
  );
  const ctx: RenderContext = { onOpenPage };
  return (
    <div className="space-y-2 text-xs leading-relaxed text-slate-700">
      {blocks.map((block, index) => renderBlock(block, index, ctx))}
    </div>
  );
}
