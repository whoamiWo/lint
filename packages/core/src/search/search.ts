import type { SearchDocMatch } from '../ports/store.js';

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
  const firstTerm = query
    .trim()
    .split(/\s+/)
    .find((term) => term.length > 0);
  const needle = (firstTerm ?? '').toLowerCase();
  const offset = needle.length > 0 ? haystack.indexOf(needle) : -1;

  if (offset < 0) {
    return normalized.slice(0, maxLength) + (normalized.length > maxLength ? '…' : '');
  }
  const half = Math.floor((maxLength - needle.length) / 2);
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
