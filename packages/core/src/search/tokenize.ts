/**
 * 中文没有空格分词，FTS5 默认 unicode61 会把整句当作一个 token，
 * 导致"缓存"这类 2 字查询完全无法命中（trigram 也只能处理 3 字以上）。
 * 日文假名与韩文谚文同理：没有空格，整句是一个 token。
 *
 * 方案：索引与查询都把 CJK 字符逐字用空格分隔，查询时用短语匹配。
 */
const CJK = /[㐀-䶿一-鿿豈-﫿぀-ヿ가-힯]/;
/** 全局版，供 replace 使用。 */
const CJK_GLOBAL = /[㐀-䶿一-鿿豈-﫿぀-ヿ가-힯]/g;
/** 词内允许保留的字符：字母、数字、下划线、连字符。 */
const WORD_CHAR = /[\p{L}\p{N}_-]/u;

export function hasCjk(text: string): boolean {
  return CJK.test(text);
}

/** 把 CJK 字符逐字分隔，ASCII 词保持原样，压缩多余空白。 */
export function spaceCjk(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(CJK_GLOBAL, (char) => ` ${char} `)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 把一个查询片段清洗成「用于匹配/高亮」的词列表。
 * - 非词字符当作**分隔符**而不是原地删除：node.js → node、js（拼成 nodejs 会漏召回）；
 * - 返回的每一项都不含空格，可直接用于摘要定位与前端高亮。
 */
export function queryTerms(query: string): string[] {
  const terms: string[] = [];
  for (const piece of query.trim().split(/\s+/)) {
    const parts = piece.split(/[^\p{L}\p{N}_-]+/u).filter((part) => part.length > 0);
    terms.push(...parts);
  }
  return terms;
}

/**
 * 构造 FTS5 MATCH 查询。
 * - 非词字符按分隔符处理，见 queryTerms；同一输入片段拆出的词组成**短语**
 *   （node.js → "node js"，与索引里相邻 token 的语义一致，不是 AND 两个独立词）；
 * - 含 CJK 的片段空格化后包成短语（"缓 存"），保证相邻序列匹配；
 *   用户输入的内部空格若两侧都是 CJK，同样并入同一短语（"缓 存" 仍表示相邻词）。
 * - 空查询返回 null，由调用方当作"无结果"处理。
 */
export function buildMatchQuery(query: string): string | null {
  const terms: string[] = [];
  // 先按空白切段，再在每个片段内部按非词字符拆分。
  // 同一输入片段里拆出的多个词组成短语（"node js"），不是两个独立 AND 词。
  for (const piece of query.trim().split(/\s+/)) {
    const parts = piece.split(/[^\p{L}\p{N}_-]+/u).filter((part) => part.length > 0);
    if (parts.length === 0) continue;
    const pieces: string[] = [];
    for (const part of parts) {
      if (hasCjk(part)) {
        const spaced = spaceCjk(part);
        if (spaced.length > 0) pieces.push(spaced);
      } else {
        pieces.push(part);
      }
    }
    if (pieces.length > 0) terms.push(`"${pieces.join(' ')}"`);
  }
  // CJK 短语之间若原本只由空白分隔，把它们合并：
  // 「缓 存」与「缓存」同义（相邻），不能退化成逐字 AND。
  const result: string[] = [];
  for (const term of terms) {
    const previous = result.at(-1);
    if (previous !== undefined && hasCjk(previous) && hasCjk(term)) {
      result[result.length - 1] = `"${previous.slice(1, -1)} ${term.slice(1, -1)}"`;
    } else {
      result.push(term);
    }
  }
  return result.length === 0 ? null : result.join(' ');
}

/** 供展示层使用的、与索引一致的高亮词（已剔除 FTS 语法字符）。 */
export function highlightTerms(query: string): string[] {
  return queryTerms(query).filter((term) => WORD_CHAR.test(term));
}
