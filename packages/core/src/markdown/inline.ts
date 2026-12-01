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
  return text.replace(/[*_`]/g, '').trim();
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
