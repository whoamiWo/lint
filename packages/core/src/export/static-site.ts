import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { normalizeLinkTarget } from '../markdown/links.js';

/**
 * 导出静态站点的纯函数渲染：
 * - 使用 remark 解析 AST 后自行生成标签，原始 HTML 节点一律不输出（防 XSS）；
 * - 内部 `[[链接]]` 与指向其他导出页面的相对 `.md` 链接重写为 `<slug>.html`；
 * - 找不到对应导出页面的链接保留为普通文字，避免死链。
 */

export interface StaticExportPage {
  pageKey: string;
  markdown: string;
}

export interface StaticSiteFile {
  relativePath: string;
  content: string;
}

export interface StaticSite {
  files: StaticSiteFile[];
  indexFileName: string;
  pageFileNames: Record<string, string>;
}

interface MdNode {
  type: string;
  value?: string;
  depth?: number;
  ordered?: boolean;
  url?: string;
  lang?: string | null;
  children?: MdNode[];
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * 静态 HTML 文件名：保留中文等可读字符，仅去掉路径分隔符与 Windows 非法字符。
 * 不做百分号编码，避免 file:// 打开 index.html 时浏览器把 `%20` 解码成空格导致找不到磁盘文件。
 */
export function pageHtmlFileName(pageKey: string): string {
  const safe = pageKey.replaceAll('/', '-').replace(/[<>:"|?*\u0000-\u001f-]+/g, '-').replace(/[-. ]+$/g, '');
  return `${safe || 'page'}.html`;
}

function safeExternalUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') return url.href;
    return null;
  } catch {
    return null;
  }
}

interface RenderContext {
  /** pageKey → 已去重的 HTML 文件名 */
  known: ReadonlyMap<string, string>;
  fromPageKey: string;
}

function joinRelativePath(baseDir: string, rel: string): string {
  const stack = baseDir ? baseDir.split('/') : [];
  for (const part of rel.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else stack.push('..');
    } else stack.push(part);
  }
  return stack.join('/');
}

/**
 * 与 Web 端 resolvePageLink 对齐的解析规则：
 * wiki 链接支持精确命中、相对路径回退、以及无目录分隔符时按文件名匹配子目录页面；
 * Markdown 相对链接按当前页面所在目录解析（支持 ./、../ 与直接写根相对路径）。
 */
function resolvePageKey(href: string, ctx: RenderContext, kind: 'wiki' | 'link'): string | null {
  const withoutHash = href.split('#')[0] ?? '';
  const normalized = normalizeLinkTarget(withoutHash);
  if (!normalized || normalized.startsWith('#')) return null;
  const { known, fromPageKey } = ctx;
  if (kind === 'wiki') {
    if (known.has(normalized)) return normalized;
    const slash = fromPageKey.lastIndexOf('/');
    const baseDir = slash >= 0 ? fromPageKey.slice(0, slash) : '';
    if (normalized.startsWith('..')) {
      const joined = joinRelativePath(baseDir, normalized);
      if (joined && known.has(joined)) return joined;
    }
    if (!normalized.includes('/')) {
      for (const key of known.keys()) {
        if (key.split('/').pop() === normalized) return key;
      }
    }
    return null;
  }
  if (known.has(normalized)) return normalized;
  const slash = fromPageKey.lastIndexOf('/');
  const baseDir = slash >= 0 ? fromPageKey.slice(0, slash) : '';
  const joined = joinRelativePath(baseDir, normalized);
  return joined && known.has(joined) ? joined : null;
}

function resolveInternalHref(target: string, ctx: RenderContext, kind: 'wiki' | 'link'): string | null {
  const key = resolvePageKey(target, ctx, kind);
  return key ? (ctx.known.get(key) ?? null) : null;
}

/** 把含 [[...]] 的文本节点渲染成内部链接或纯文本。 */
function renderTextWithWikilinks(value: string, ctx: RenderContext): string {
  const parts = value.split(/(\[\[[^\]]+\]\])/g);
  return parts.map((part) => {
    const match = /^\[\[([^\]]+)\]\]$/.exec(part);
    if (!match) return escapeHtml(part);
    const inner = match[1] ?? '';
    const [rawTarget, rawLabel] = inner.split('|');
    const target = (rawTarget ?? '').trim();
    const label = (rawLabel ?? target).trim();
    const href = resolveInternalHref(target, ctx, 'wiki');
    if (!href) return `<span class="missing" title="未导出该页面">${escapeHtml(label)}</span>`;
    return `<a class="internal" href="${href}">${escapeHtml(label || target)}</a>`;
  }).join('');
}

function renderChildren(nodes: readonly MdNode[], ctx: RenderContext): string {
  return nodes.map((node) => renderInline(node, ctx)).join('');
}

function renderInline(node: MdNode, ctx: RenderContext): string {
  switch (node.type) {
    case 'text':
      return renderTextWithWikilinks(node.value ?? '', ctx);
    case 'inlineCode':
      return `<code>${escapeHtml(node.value ?? '')}</code>`;
    case 'strong':
      return `<strong>${renderChildren(node.children ?? [], ctx)}</strong>`;
    case 'emphasis':
      return `<em>${renderChildren(node.children ?? [], ctx)}</em>`;
    case 'delete':
      return `<del>${renderChildren(node.children ?? [], ctx)}</del>`;
    case 'break':
      return '<br />';
    case 'link': {
      const label = renderChildren(node.children ?? [], ctx);
      const raw = node.url ?? '';
      if (/^(https?:|mailto:)/i.test(raw)) {
        const url = safeExternalUrl(raw);
        return url ? `<a href="${escapeHtml(url)}" rel="noreferrer">${label}</a>` : label;
      }
      const internal = resolveInternalHref(raw, ctx, 'link');
      if (internal) return `<a class="internal" href="${internal}">${label}</a>`;
      // 外部其他协议（javascript: 等）一律降级为纯文本
      return label;
    }
    case 'linkReference':
      return renderChildren(node.children ?? [], ctx);
    case 'image':
      // 静态离线包不加载外部图片；本地图片仅输出说明文字
      return `<span class="image-alt">[图片：${escapeHtml(node.value ?? '')}]</span>`;
    case 'html':
      // 不渲染原始 HTML，注释标记自然消失，正文安全文本不受影响
      return '';
    default:
      return node.value !== undefined ? escapeHtml(node.value) : renderChildren(node.children ?? [], ctx);
  }
}

function renderBlock(node: MdNode, ctx: RenderContext): string {
  switch (node.type) {
    case 'heading': {
      const level = Math.min(Math.max(node.depth ?? 2, 1), 6);
      return `<h${level}>${renderChildren(node.children ?? [], ctx)}</h${level}>`;
    }
    case 'paragraph':
      return `<p>${renderChildren(node.children ?? [], ctx)}</p>`;
    case 'code':
      return `<pre><code${node.lang ? ` data-lang="${escapeHtml(node.lang)}"` : ''}>${escapeHtml(node.value ?? '')}</code></pre>`;
    case 'blockquote':
      return `<blockquote>${(node.children ?? []).map((child) => renderBlock(child, ctx)).join('\n')}</blockquote>`;
    case 'list': {
      const tag = node.ordered ? 'ol' : 'ul';
      const items = (node.children ?? [])
        .map((item) => `<li>${(item.children ?? []).map((child) => renderBlock(child, ctx)).join('')}</li>`)
        .join('');
      return `<${tag}>${items}</${tag}>`;
    }
    case 'listItem':
      return `<li>${renderChildren(node.children ?? [], ctx)}</li>`;
    case 'thematicBreak':
      return '<hr />';
    case 'table': {
      const rows = node.children ?? [];
      const body = rows.slice(1).map((row) => `<tr>${(row.children ?? []).map((cell) => `<td>${renderInline(cell, ctx)}</td>`).join('')}</tr>`).join('');
      const headCells = rows[0] ? (rows[0].children ?? []).map((cell) => `<th>${renderChildren(cell.children ?? [], ctx)}</th>`).join('') : '';
      return `<table>${headCells ? `<thead><tr>${headCells}</tr></thead>` : ''}<tbody>${body}</tbody></table>`;
    }
    case 'html':
      // 跳过 wiki:auto 注释标记本身及其节点；auto 区块正文在 AST 中仍是独立节点
      return '';
    default:
      return `<p>${renderChildren(node.children ?? [], ctx)}</p>`;
  }
}

const STYLES = `body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;max-width:860px;margin:2rem auto;padding:0 1.25rem;color:#1e293b;line-height:1.65}
a{color:#1d4ed8;text-decoration:none}a:hover{text-decoration:underline}
nav{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:.75rem 1rem;margin-bottom:1.5rem;font-size:.9rem}
pre{background:#f8fafc;padding:1rem;border-radius:6px;overflow:auto}code{background:#f1f5f9;padding:.1rem .3rem;border-radius:4px}
pre code{background:none;padding:0}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:.35rem .6rem;text-align:left}
blockquote{border-left:3px solid #cbd5e1;margin:1rem 0;padding-left:1rem;color:#475569}.missing{color:#94a3b8;border-bottom:1px dashed #cbd5e1}
.back{font-size:.85rem}`;

function wrapHtml(title: string, body: string): string {
  return `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">\n<title>${escapeHtml(title)} · LintWiki</title>\n<style>${STYLES}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

export function renderStaticSite(
  pages: readonly StaticExportPage[],
  options: { title?: string } = {},
): StaticSite {
  const siteTitle = options.title?.trim() || 'LintWiki 知识库';
  const parser = unified().use(remarkParse);
  const sorted = [...pages].sort((left, right) => left.pageKey.localeCompare(right.pageKey));

  // 分配互不冲突的 HTML 文件名：Windows 文件系统大小写不敏感，且 index.html 专属于目录页。
  const usedLower = new Set<string>(['index.html']);
  const knownPageKeys = new Map<string, string>();
  const files: StaticSiteFile[] = [];
  const pageFileNames: Record<string, string> = {};

  for (const page of sorted) {
    const baseName = pageHtmlFileName(page.pageKey).replace(/\.html$/, '');
    let candidate = `${baseName}.html`;
    for (let seq = 2; usedLower.has(candidate.toLowerCase()); seq += 1) {
      candidate = `${baseName}-${seq}.html`;
    }
    usedLower.add(candidate.toLowerCase());
    knownPageKeys.set(page.pageKey, candidate);
  }

  for (const page of sorted) {
    const fileName = knownPageKeys.get(page.pageKey)!;
    pageFileNames[page.pageKey] = fileName;
    const ast = parser.parse(page.markdown) as unknown as { children?: MdNode[] };
    const ctx: RenderContext = { known: knownPageKeys, fromPageKey: page.pageKey };
    const children = (ast.children ?? []).map((child) => renderBlock(child, ctx)).filter(Boolean);
    const body = `<nav><a class="back" href="index.html">← 返回目录：${escapeHtml(siteTitle)}</a></nav>\n<main>\n${children.join('\n')}\n</main>`;
    files.push({ relativePath: fileName, content: wrapHtml(page.pageKey, body) });
  }

  const indexItems = sorted
    .map((page) => `<li><a class="internal" href="${knownPageKeys.get(page.pageKey)}">${escapeHtml(page.pageKey)}</a></li>`)
    .join('\n');
  files.unshift({
    relativePath: 'index.html',
    content: wrapHtml(siteTitle, `<main>\n<h1>${escapeHtml(siteTitle)}</h1>\n<p>共 ${sorted.length} 个页面，点击任意页面离线阅读。</p>\n<ul>\n${indexItems}\n</ul>\n</main>`),
  });

  return { files, indexFileName: 'index.html', pageFileNames };
}
