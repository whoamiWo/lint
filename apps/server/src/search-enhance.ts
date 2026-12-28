import { buildMatchQuery, hasCjk, spaceCjk } from '@lintwiki/core/search/tokenize';

/**
 * 给英文/数字末尾片段加前缀通配（如 red → "red"*），中文仍保持短语匹配避免泛化。
 * 输入含 FTS 特殊字符时 buildMatchQuery 已做清洗，因此这里只在原有 token 后追加 *。
 */
export function buildPrefixMatchQuery(query: string): string | null {
  const base = buildMatchQuery(query);
  if (!base) return null;
  const pieces = query.trim().split(/\s+/).filter(Boolean);
  // 只对「单个英文词」加前缀通配，多短语组合保持精确，避免语义跑偏。
  if (pieces.length !== 1 || hasCjk(pieces[0]!)) return base;
  const clean = pieces[0]!.split(/[^\p{L}\p{N}_-]+/u).filter(Boolean);
  if (clean.length !== 1 || clean[0]!.length < 2) return base;
  return `${base}*`;
}

/** 多词 AND 全部落空时的降级：拆成短语 OR，让部分匹配的词也能被找到。 */
export function buildFallbackOrQuery(query: string): string | null {
  const terms: string[] = [];
  for (const piece of query.trim().split(/\s+/)) {
    const parts = piece.split(/[^\p{L}\p{N}_-]+/u).filter(Boolean);
    for (const part of parts) {
      terms.push(`"${hasCjk(part) ? spaceCjk(part) : part}"`);
    }
  }
  if (terms.length < 2) return null;
  return terms.map((term) => `${term}`).join(' OR ');
}

export interface RankableHit {
  pageKey: string;
  path: string;
  score: number;
}

/** 标题（pageKey 末段）直接包含查询词的排在前面，并标记 titleMatch 供界面解释命中原因。 */
export function rankWithTitleBoost<T extends RankableHit>(
  hits: T[],
  query: string,
): Array<T & { titleMatch: boolean }> {
  const needles = query
    .toLowerCase()
    .split(/\s+/)
    .map((piece) => piece.replace(/[^\p{L}\p{N}_-]/gu, ''))
    .filter(Boolean);
  return hits
    .map((hit) => {
      const title = (hit.pageKey.split('/').pop() ?? hit.pageKey).toLowerCase();
      const titleMatch = needles.length > 0 && needles.every((needle) => title.includes(needle));
      return { ...hit, titleMatch };
    })
    .sort((a, b) => {
      if (a.titleMatch !== b.titleMatch) return a.titleMatch ? -1 : 1;
      return a.score - b.score;
    });
}
