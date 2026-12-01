/**
 * 行内 Markdown 标记处理：单一来源，避免「抽取时去标记、核对时不去」这类两侧漂移。
 */

/** 去掉行内强调、行内代码与链接语法，保留人实际读到的文字。 */
export function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .trim();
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
