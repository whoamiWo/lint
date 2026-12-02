/**
 * 与 core 搜索相同的查询清洗，前端只复制这一个纯函数。
 * Web 包不依赖 core：Vite 不会解析 workspace 的 TypeScript 子路径。
 */
export function highlightTerms(query: string): string[] {
  const terms: string[] = [];
  for (const piece of query.trim().split(/\s+/)) {
    const parts = piece.split(/[^\p{L}\p{N}_-]+/u).filter((part) => part.length > 0);
    terms.push(...parts);
  }
  return terms;
}
