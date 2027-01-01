import type { SearchDocMatch } from '../ports/store.js';
import { queryTerms } from './tokenize.js';

export interface SearchHit {
  pageKey: string;
  path: string;
  snippet: string;
  score: number;
}

/**
 * 从原文截取摘要：优先围绕查询词，找不到就取开头。
 * 不依赖 FTS 的 snippet()，因为索引内容是 CJK 空格化后的文本，
 * 直接展示会有多余空格。
 */
export function makeSnippet(raw: string, query: string, maxLength = 96): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  const haystack = normalized.toLowerCase();
  // 用与 MATCH 一致的清洗产物定位命中词：query 里的引号/星号被剔除后，
  // 原词往往并不出现在正文里，拿它去 indexOf 只会得到 -1，
  // 摘要退化成「从头截一段」且前端无法高亮。
  const needles = queryTerms(query)
    .map((term) => term.toLowerCase())
    .filter((term) => term.length > 0);
  // 优先用出现位置最靠前的命中词定位摘要：否则用户查「缓存 Redis」时，
  // 正文里早出现的 Redis 会被放后面的 needles[0] 抢掉窗口位置。
  let offset = -1;
  let needle = '';
  for (const candidate of needles) {
    const found = haystack.indexOf(candidate);
    if (found >= 0 && (offset < 0 || found < offset)) {
      offset = found;
      needle = candidate;
    }
  }
  if (offset < 0 && needles.length > 0) needle = needles[0]!;

  if (offset < 0) {
    return normalized.slice(0, maxLength) + (normalized.length > maxLength ? '…' : '');
  }
  // 命中词本身比窗口还长时 half 会变负，截断反而把命中词切掉。
  const half = Math.max(0, Math.floor((maxLength - needle.length) / 2));
  const start = Math.max(0, offset - half);
  const end = Math.min(normalized.length, offset + needle.length + half);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return `${prefix}${normalized.slice(start, end)}${suffix}`;
}

/** 去掉索引文本里的空格，仅用于展示。 */
export function despace(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function toHits(matches: readonly SearchDocMatch[], query: string): SearchHit[] {
  return matches.map((match) => ({
    pageKey: match.pageKey,
    path: match.path,
    snippet: makeSnippet(match.raw, query),
    score: match.score,
  }));
}
