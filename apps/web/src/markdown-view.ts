/**
 * 轻量 Markdown 解析（无第三方依赖）。
 * 只负责把页面正文解析成安全、可渲染的节点树：
 * - 不产生原始 HTML，渲染层交给 React 转义；
 * - 内部链接按与 lint 引擎一致的规则解析成 pageKey，找不到则标记为未生成；
 * - 外部链接只允许 http/https/mailto，图片不自动加载外部资源。
 */

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'del'; children: InlineNode[] }
  | { type: 'link'; href: string; external: boolean; pageKey?: string | null; children: InlineNode[] }
  | { type: 'wikilink'; target: string; label: string; pageKey: string | null };

export type MarkdownBlock =
  | { type: 'heading'; level: number; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'code'; language: string; value: string }
  | { type: 'list'; ordered: boolean; items: InlineNode[][] }
  | { type: 'quote'; children: InlineNode[] }
  | { type: 'table'; header: InlineNode[][]; rows: InlineNode[][][] }
  | { type: 'hr' };

export interface MarkdownOptions {
  fromPageKey: string;
  knownPageKeys: Iterable<string>;
  /** 外部传入已解析好的 blocks 时可省略。 */
  knownPageKeysReady?: boolean;
}

export interface TocItem {
  id: string;
  level: number;
  text: string;
}

/** 提取纯文本用于目录展示（去掉链接标记但保留文字）。 */
export function plainInlineText(nodes: readonly InlineNode[]): string {
  return nodes.map((node) => {
    if (node.type === 'text' || node.type === 'code') return node.value;
    if ('children' in node) return plainInlineText(node.children);
    if (node.type === 'wikilink') return node.label;
    return '';
  }).join('');
}

/** 从 blocks 提取 1-3 级标题目录；锚点 id 与渲染时的 headingId 一一对应。 */
export function extractTocFromBlocks(blocks: readonly MarkdownBlock[]): TocItem[] {
  const items: TocItem[] = [];
  blocks.forEach((block, index) => {
    if (block.type !== 'heading' || block.level > 3) return;
    items.push({ id: `section-${index}`, level: block.level, text: plainInlineText(block.children) });
  });
  return items;
}

export function headingSlug(text: string): string {
  const slug = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]+/gu, '').replace(/\s+/g, '-');
  return slug || 'section';
}

export type PageLinkKind = 'wiki' | 'link';

const SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function splitLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n');
}

function joinPosix(base: string, target: string): string {
  const parts = [...(base ? base.split('/') : []), ...target.split('/')];
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return '';
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join('/');
}

/** 归一化内部链接目标，与 packages/core/src/markdown/links.ts 保持一致。 */
export function normalizePageTarget(raw: string): string {
  let target = raw.trim();
  if (target === '' || /^[A-Za-z]:/.test(target) || SCHEME_PATTERN.test(target)) return '';
  const hashIndex = target.indexOf('#');
  if (hashIndex >= 0) target = target.slice(0, hashIndex);
  try {
    target = decodeURIComponent(target);
  } catch {
    // 非法转义保持原样
  }
  target = target.replaceAll('\\', '/');
  const stack: string[] = [];
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else stack.push('..');
      continue;
    }
    stack.push(part);
  }
  return stack.join('/').replace(/\.md$/i, '');
}

/**
 * 解析页面链接：返回命中的 pageKey，找不到返回 null。
 * kind='wiki' 对应 [[...]]，kind='link' 对应 [text](path)。
 */
export function resolvePageLink(
  target: string,
  fromPageKey: string,
  knownPageKeys: Iterable<string>,
  kind: PageLinkKind,
  rootRelative = false,
): string | null {
  const known = knownPageKeys instanceof Set ? (knownPageKeys as Set<string>) : new Set(knownPageKeys);
  const normalized = normalizePageTarget(target);
  if (normalized === '') return null;

  if (rootRelative) {
    const key = normalized.replace(/^\/+/, '');
    return known.has(key) ? key : null;
  }

  const slash = fromPageKey.lastIndexOf('/');
  const baseDir = slash >= 0 ? fromPageKey.slice(0, slash) : '';

  if (kind === 'wiki') {
    if (known.has(normalized)) return normalized;
    if (normalized.startsWith('..')) {
      const joined = joinPosix(baseDir, normalized);
      return joined !== '' && known.has(joined) ? joined : null;
    }
    if (!normalized.includes('/')) {
      for (const key of known) {
        if (key.split('/').pop() === normalized) return key;
      }
    }
    return null;
  }

  const joined = joinPosix(baseDir, normalized);
  return joined !== '' && known.has(joined) ? joined : null;
}

function stripCommentBlocks(lines: string[]): string[] {
  const result: string[] = [];
  let inComment = false;
  for (const line of lines) {
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    if (/^\s*<!--/.test(line)) {
      if (!line.includes('-->')) inComment = true;
      continue;
    }
    result.push(line);
  }
  return result;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (char === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char ?? '';
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  if (!line.includes('-')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

const FENCE_PATTERN = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_PATTERN = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_PATTERN = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_PATTERN = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE_PATTERN = /^\s{0,3}>\s?/;

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE_PATTERN.test(line) ||
    HEADING_PATTERN.test(line) ||
    HR_PATTERN.test(line) ||
    LIST_PATTERN.test(line) ||
    QUOTE_PATTERN.test(line) ||
    /^\s*<!--/.test(line) ||
    (line.includes('|') && next !== undefined && isTableSeparator(next))
  );
}

function parseInlineWithKnown(text: string, fromPageKey: string, known: Set<string>): InlineNode[] {
  const nodes: InlineNode[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer !== '') {
      nodes.push({ type: 'text', value: buffer });
      buffer = '';
    }
  };
  const parseNested = (inner: string): InlineNode[] => parseInlineWithKnown(inner, fromPageKey, known);

  let i = 0;
  while (i < text.length) {
    const char = text[i] ?? '';

    // 反斜杠转义
    if (char === '\\' && i + 1 < text.length && /[\\`*_{}\[\]()#+\-.!|~>]/.test(text[i + 1] ?? '')) {
      buffer += text[i + 1] ?? '';
      i += 2;
      continue;
    }

    // 行内代码
    if (char === '`') {
      let tickCount = 0;
      while (text[i + tickCount] === '`') tickCount += 1;
      const ticks = '`'.repeat(tickCount);
      const close = text.indexOf(ticks, i + tickCount);
      if (close >= 0) {
        let value = text.slice(i + tickCount, close);
        if (value.length >= 2 && value.startsWith(' ') && value.endsWith(' ') && value.trim() !== '') {
          value = value.slice(1, -1);
        }
        flush();
        nodes.push({ type: 'code', value });
        i = close + tickCount;
        continue;
      }
      buffer += ticks;
      i += tickCount;
      continue;
    }

    // Wiki 链接 [[target]] / [[target|label]]
    if (text.startsWith('[[', i)) {
      const close = text.indexOf(']]', i + 2);
      const inner = close >= 0 ? text.slice(i + 2, close) : '';
      if (close >= 0 && inner.trim() !== '') {
        const pipe = inner.indexOf('|');
        const rawTarget = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
        const rawLabel = (pipe >= 0 ? inner.slice(pipe + 1) : '').trim();
        const defaultLabel = rawTarget.split('#')[0]?.trim() || rawTarget;
        flush();
        nodes.push({
          type: 'wikilink',
          target: rawTarget,
          label: rawLabel !== '' ? rawLabel : defaultLabel,
          pageKey: resolvePageLink(rawTarget, fromPageKey, known, 'wiki'),
        });
        i = close + 2;
        continue;
      }
    }

    // 图片：不加载外部资源，只保留替代文字
    if (text.startsWith('![', i)) {
      const rest = text.slice(i);
      const match = /^!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/.exec(rest);
      if (match) {
        const alt = (match[1] ?? '').trim();
        flush();
        nodes.push({ type: 'text', value: `[图片：${alt !== '' ? alt : '未命名'}]` });
        i += match[0].length;
        continue;
      }
    }

    // Markdown 链接 [text](url)
    if (char === '[') {
      const rest = text.slice(i);
      const match = /^\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/.exec(rest);
      if (match) {
        const label = match[1] ?? '';
        const url = (match[2] ?? '').trim();
        flush();
        if (/^(https?:\/\/|mailto:)/i.test(url)) {
          nodes.push({ type: 'link', href: url, external: true, children: parseNested(label) });
          i += match[0].length;
          continue;
        }
        if (url === '' || url.startsWith('#') || SCHEME_PATTERN.test(url)) {
          // 危险协议（javascript: 等）或页内锚点：只显示文字，不生成链接
          nodes.push({ type: 'text', value: label });
          i += match[0].length;
          continue;
        }
        const rootRelative = url.startsWith('/');
        const pageKey = resolvePageLink(url, fromPageKey, known, 'link', rootRelative);
        nodes.push({ type: 'link', href: url, external: false, pageKey, children: parseNested(label) });
        i += match[0].length;
        continue;
      }
    }

    // 粗体
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const marker = text.slice(i, i + 2);
      const close = text.indexOf(marker, i + 2);
      const inner = close > i + 2 ? text.slice(i + 2, close) : '';
      if (close > 0 && inner.trim() !== '') {
        flush();
        nodes.push({ type: 'strong', children: parseNested(inner) });
        i = close + 2;
        continue;
      }
    }

    // 删除线
    if (text.startsWith('~~', i)) {
      const close = text.indexOf('~~', i + 2);
      const inner = close > i + 2 ? text.slice(i + 2, close) : '';
      if (close > 0 && inner.trim() !== '') {
        flush();
        nodes.push({ type: 'del', children: parseNested(inner) });
        i = close + 2;
        continue;
      }
    }

    // 斜体
    if (char === '*' && text[i + 1] !== '*') {
      const close = text.indexOf('*', i + 1);
      const inner = close > i + 1 ? text.slice(i + 1, close) : '';
      if (close > 0 && inner.trim() !== '' && !/^\s/.test(inner) && !/\s$/.test(inner)) {
        flush();
        nodes.push({ type: 'em', children: parseNested(inner) });
        i = close + 1;
        continue;
      }
    }

    buffer += char;
    i += 1;
  }

  flush();
  return nodes;
}

export function parseInline(text: string, fromPageKey: string, knownPageKeys: Iterable<string>): InlineNode[] {
  const known = knownPageKeys instanceof Set ? (knownPageKeys as Set<string>) : new Set(knownPageKeys);
  return parseInlineWithKnown(text, fromPageKey, known);
}

export function parseMarkdownBlocks(markdown: string, options: MarkdownOptions): MarkdownBlock[] {
  const known =
    options.knownPageKeys instanceof Set ? (options.knownPageKeys as Set<string>) : new Set(options.knownPageKeys);
  const lines = stripCommentBlocks(splitLines(markdown));
  const inline = (text: string): InlineNode[] => parseInlineWithKnown(text, options.fromPageKey, known);
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    // 围栏代码块
    const fenceMatch = FENCE_PATTERN.exec(line);
    if (fenceMatch) {
      const fence = fenceMatch[1] ?? '```';
      const fenceChar = fence[0] ?? '`';
      const fenceLength = fence.length;
      const language = (fenceMatch[2] ?? '').trim().split(/\s+/)[0] ?? '';
      const body: string[] = [];
      i += 1;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const trimmed = current.trim();
        if (
          trimmed.startsWith(fenceChar.repeat(fenceLength)) &&
          /^[`~]+$/.test(trimmed) &&
          trimmed.length >= fenceLength
        ) {
          i += 1;
          break;
        }
        body.push(current);
        i += 1;
      }
      blocks.push({ type: 'code', language, value: body.join('\n') });
      continue;
    }

    // 标题
    const headingMatch = HEADING_PATTERN.exec(line);
    if (headingMatch) {
      const level = (headingMatch[1] ?? '#').length;
      blocks.push({ type: 'heading', level, children: inline(headingMatch[2] ?? '') });
      i += 1;
      continue;
    }

    // 水平线
    if (HR_PATTERN.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // 引用
    if (QUOTE_PATTERN.test(line)) {
      const parts: string[] = [];
      while (i < lines.length && QUOTE_PATTERN.test(lines[i] ?? '')) {
        parts.push((lines[i] ?? '').replace(QUOTE_PATTERN, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', children: inline(parts.join('\n')) });
      continue;
    }

    // 列表
    const listMatch = LIST_PATTERN.exec(line);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[2] ?? '');
      const items: InlineNode[][] = [];
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const itemMatch = LIST_PATTERN.exec(current);
        if (itemMatch && /^\d/.test(itemMatch[2] ?? '') === ordered) {
          items.push(inline(itemMatch[3] ?? ''));
          i += 1;
          continue;
        }
        if (current.trim() === '') {
          // 空行后若还是同类列表项，则继续同一列表
          let lookahead = i + 1;
          while (lookahead < lines.length && (lines[lookahead] ?? '').trim() === '') lookahead += 1;
          const nextItem = LIST_PATTERN.exec(lines[lookahead] ?? '');
          if (nextItem && /^\d/.test(nextItem[2] ?? '') === ordered) {
            i = lookahead;
            continue;
          }
          break;
        }
        if (/^\s+\S/.test(current) && !itemMatch) {
          // 缩进的续行并入上一条
          const last = items[items.length - 1];
          if (last) {
            last.push({ type: 'text', value: `\n${current.trim()}` });
            i += 1;
            continue;
          }
        }
        break;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // 表格
    if (line.includes('|') && isTableSeparator(lines[i + 1] ?? '')) {
      const header = splitTableRow(line).map(inline);
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length) {
        const current = lines[i] ?? '';
        if (current.trim() === '' || !current.includes('|')) break;
        const cells = splitTableRow(current);
        while (cells.length < header.length) cells.push('');
        rows.push(cells.slice(0, header.length).map(inline));
        i += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    // 段落
    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? '';
      if (current.trim() === '') break;
      if (paragraphLines.length > 0 && startsBlock(current, lines[i + 1])) break;
      paragraphLines.push(current);
      i += 1;
    }
    if (paragraphLines.length > 0) {
      blocks.push({ type: 'paragraph', children: inline(paragraphLines.join('\n')) });
    }
  }

  return blocks;
}
