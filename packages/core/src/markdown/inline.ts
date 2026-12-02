/**
 * 行内 Markdown 标记处理：单一来源，避免「抽取时去标记、核对时不去」这类两侧漂移。
 */

/**
 * 去掉行内强调与行内代码，保留链接结构。
 *
 * 链接必须保留：[[目标]] / [文字](url) 是语义结构而非装饰，
 * 剥成纯文本会让页面里的链接变成死文本（用户点不了），
 * 也让断链规则对来源里的链接完全失效。
 */
export function stripInlineMarkdown(text: string): string {
  // 链接目标与行内代码里的 *_` 是标识符字符，不是强调装饰：
  // 逐字符剔除会把 [[a_page]] 变成 [[apage]]、URL 的 x_y 变成 xy，
  // 写进页面即成死链。先把这两类片段保护起来，再剥强调标记。
  const protectedSegments: string[] = [];
  const protect = (segment: string): string => {
    protectedSegments.push(segment);
    return `\u0000${protectedSegments.length - 1}\u0000`;
  };
  const working = text
    .replace(/\[\[[^\]]+\]\]/g, (match) => protect(match))
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, (match) => protect(match))
    .replace(/`[^`]*`/g, (match) => protect(match.slice(1, -1)))
    .replace(/[*_`]/g, '');
  return working.replace(/\u0000(\d+)\u0000/g, (_, index: string) => protectedSegments[Number(index)] ?? '').trim();
}

/**
 * 用于「引用是否落在这一段原文里」的比较：去结构符号 + 去行内标记 + 折叠空白。
 * 行首的列表符号与编号属于版面而非文句（跨条目的引用会把这些带进来），
 * 折叠空白让原文换行、引用写成一行的情形也能对上。
 */
export function normalizeForComparison(text: string): string {
  const withoutStructure = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/, ''))
    .join('\n');
  return stripInlineMarkdown(withoutStructure).replace(/\s+/g, ' ').trim();
}
