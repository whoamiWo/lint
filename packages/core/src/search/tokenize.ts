/**
 * 中文没有空格分词，FTS5 默认 unicode61 会把整句当作一个 token，
 * 导致"缓存"这类 2 字查询完全无法命中（trigram 也只能处理 3 字以上）。
 *
 * 方案：索引与查询都把 CJK 字符逐字用空格分隔，查询时用短语匹配。
 * 实测 2/3/4 字中文、ASCII 单词、中英混合均能命中。
 */
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

export function hasCjk(text: string): boolean {
  return CJK.test(text);
}

/** 把 CJK 字符逐字分隔，ASCII 词保持原样，压缩多余空白。 */
export function spaceCjk(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g, (char) => ` ${char} `)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 构造 FTS5 MATCH 查询。
 * - 先按白名单过滤字符（CJK、字母、数字、下划线、连字符），
 *   这样用户输入的引号、星号、斜杠等 FTS 语法字符不会进入查询；
 * - 含 CJK 的片段空格化后包成短语（"缓 存"），保证是相邻序列匹配；
 * - ASCII 词原样传递，FTS5 会做大小写归一。
 * - 空查询返回 null，由调用方当作"无结果"处理。
 */
export function buildMatchQuery(query: string): string | null {
  const terms: string[] = [];
  for (const piece of query.trim().split(/\s+/)) {
    // 白名单：保留 CJK、字母、数字、下划线与连字符，其余一律剔除。
    const cleaned = piece.replace(/[^\p{L}\p{N}_-]/gu, '');
    if (cleaned.length === 0) continue;
    if (hasCjk(cleaned)) {
      const spaced = spaceCjk(cleaned);
      if (spaced.length > 0) terms.push(`"${spaced}"`);
    } else {
      terms.push(`"${cleaned}"`);
    }
  }
  return terms.length === 0 ? null : terms.join(' ');
}
