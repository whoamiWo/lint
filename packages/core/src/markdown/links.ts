import { unified } from 'unified';
import remarkParse from 'remark-parse';

export type ExtractedLinkKind = 'wiki' | 'link' | 'external' | 'anchor';
export interface ExtractedLink { kind: ExtractedLinkKind; target: string; line: number }

type AstNode = { type: string; value?: string; url?: string; position?: { start?: { line?: number }; end?: { line?: number } }; children?: AstNode[] };
const parser = unified().use(remarkParse);

export function normalizeLinkTarget(raw: string): string {
  const target = raw.trim();
  if (/^[a-z]+:\/\//i.test(target)) return target;
  if (target.startsWith('#')) return target;
  // 盘符绝对路径在 Wiki 内没有意义，不猜测其含义。
  if (/^[A-Za-z]:/.test(target)) return '';
  const withoutAnchor = target.split('#', 1)[0] ?? '';
  const normalized = withoutAnchor.replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.');
  const stack: string[] = [];
  for (const part of normalized) {
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/').replace(/\.md$/i, '');
}

function lineAt(startLine: number, text: string, offset: number): number {
  return startLine + (text.slice(0, offset).match(/\n/g)?.length ?? 0);
}

export function extractLinks(markdown: string): ExtractedLink[] {
  const tree = parser.parse(markdown) as unknown as AstNode;
  const result: ExtractedLink[] = [];

  function visit(node: AstNode): void {
    if (node.type === 'link' && typeof node.url === 'string') {
      const line = node.position?.start?.line ?? 1;
      const target = node.url;
      const kind: ExtractedLinkKind = /^https?:\/\//i.test(target)
        ? 'external'
        : target.startsWith('#')
          ? 'anchor'
          : 'link';
      const normalizedTarget = kind === 'link' ? normalizeLinkTarget(target) : target;
      if (normalizedTarget.length > 0) result.push({ kind, target: normalizedTarget, line });
      return;
    }
    if (node.type === 'inlineCode' || node.type === 'code') return;
    if (node.type === 'text' && typeof node.value === 'string') {
      const matcher = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
      for (const match of node.value.matchAll(matcher)) {
        const rawTarget = match[1]?.trim();
        if (!rawTarget) continue;
        const normalized = normalizeLinkTarget(rawTarget);
        // 归一化后为空（例如盘符绝对路径）表示「无法解析为 Wiki 内链接」，
        // 不能 push：引擎会把空 target 判成不存在，页面被误报断链。
        if (normalized.length === 0) continue;
        result.push({ kind: 'wiki', target: normalized, line: lineAt(node.position?.start?.line ?? 1, node.value, match.index ?? 0) });
      }
      return;
    }
    for (const child of node.children ?? []) visit(child);
  }

  visit(tree);
  return result.sort((a, b) => a.line - b.line);
}
