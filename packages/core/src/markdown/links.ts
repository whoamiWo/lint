import { unified } from 'unified';
import remarkParse from 'remark-parse';

export type ExtractedLinkKind = 'wiki' | 'link' | 'external' | 'anchor';
export interface ExtractedLink {
  kind: ExtractedLinkKind;
  target: string;
  line: number;
  /** Markdown 根相对路径必须保留前导 /，避免与页面目录相对链接混淆。 */
  rootRelative?: boolean;
}

type AstNode = { type: string; value?: string; url?: string; position?: { start?: { line?: number }; end?: { line?: number } }; children?: AstNode[] };
const parser = unified().use(remarkParse);

export function normalizeLinkTarget(raw: string): string {
  const target = raw.trim();
  // 盘符绝对路径在 Wiki 内没有意义，不猜测其含义。
  if (/^[A-Za-z]:/.test(target)) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
  if (target.startsWith('#')) return target;
  // 盘符绝对路径在 Wiki 内没有意义，不猜测其含义。
  if (/^[A-Za-z]:/.test(target)) return '';
  const withoutAnchor = target.split('#', 1)[0] ?? '';
  // Markdown 链接里的空格与中文必须百分号编码；解码失败时保留原样，按原样匹配。
  let decoded = withoutAnchor;
  try {
    decoded = decodeURIComponent(withoutAnchor);
  } catch {
    decoded = withoutAnchor;
  }
  const normalized = decoded.replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.');
  const stack: string[] = [];
  for (const part of normalized) {
    if (part === '..') {
      // 保留越出当前目录的 '..'：归一化不知道所在页面，把它吃掉会把
      // docs/sub 下的 ../sibling/b 错当成 sibling/b，误报断链。
      // 真正需要抵消的中间段仍然抵消，由引擎按页面目录做最终归一。
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else stack.push('..');
    } else stack.push(part);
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
      const kind: ExtractedLinkKind = /^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[A-Za-z]:/.test(target)
        ? 'external'
        : target.startsWith('#')
          ? 'anchor'
          : 'link';
      const normalizedTarget = kind === 'link' ? normalizeLinkTarget(target) : target;
      if (normalizedTarget.length > 0) result.push({
        kind, target: normalizedTarget, line,
        ...(kind === 'link' && target.trim().startsWith('/') ? { rootRelative: true } : {}),
      });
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
