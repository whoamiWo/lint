import type { LintWikiConfig } from '../config/schema.js';

export type MappingFailure = 'MISSING_FRONTMATTER_KEY' | 'INVALID_PAGE_KEY';

export type MappingResult =
  | { pageKey: string; via: 'explicit' | 'frontmatter' | 'directory' }
  | { failure: MappingFailure };

export interface ResolveInput {
  relativePath: string;
  frontmatter: Record<string, string>;
  config: LintWikiConfig;
}

const MAX_SEGMENT_LENGTH = 80;

/** 单段 slug 化：保留中英文与数字，其余折叠为连字符。 */
export function slugSegment(segment: string): string {
  const slug = segment
    .trim()
    .toLowerCase()
    .replace(/[\s_/\\]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SEGMENT_LENGTH)
    .replace(/-+$/g, '');
  return slug.length > 0 ? slug : 'section';
}

/** pageKey 必须是相对、无反斜杠、无盘符、无 .. 的层级路径。 */
export function isValidPageKey(pageKey: string): boolean {
  if (pageKey.length === 0 || pageKey.length > 200) return false;
  if (pageKey.startsWith('/') || pageKey.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(pageKey)) return false;
  if (pageKey.includes('\\')) return false;
  if (pageKey.includes('\u0000')) return false;
  const segments = pageKey.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

function fromDirectory(relativePath: string): string {
  const withoutExtension = relativePath.replace(/\.md$/i, '');
  return withoutExtension.split('/').map(slugSegment).join('/');
}

/**
 * 三级映射：explicit → frontmatter → directory。
 * 任何一级产生非法 key 都直接失败，不降级猜测。
 */
export function resolvePageKey(input: ResolveInput): MappingResult {
  const { relativePath, frontmatter, config } = input;
  if (!isValidPageKey(relativePath)) return { failure: 'INVALID_PAGE_KEY' };

  const explicit = config.pageMapping.explicit[relativePath];
  if (explicit !== undefined) {
    return isValidPageKey(explicit) ? { pageKey: explicit, via: 'explicit' } : { failure: 'INVALID_PAGE_KEY' };
  }

  if (config.pageMapping.strategy === 'explicit') {
    return { failure: 'MISSING_FRONTMATTER_KEY' };
  }

  if (config.pageMapping.strategy === 'frontmatter') {
    const value = frontmatter[config.pageMapping.frontmatterKey];
    if (value === undefined || value.trim() === '') return { failure: 'MISSING_FRONTMATTER_KEY' };
    return isValidPageKey(value) ? { pageKey: value, via: 'frontmatter' } : { failure: 'INVALID_PAGE_KEY' };
  }

  const derived = fromDirectory(relativePath);
  return isValidPageKey(derived) ? { pageKey: derived, via: 'directory' } : { failure: 'INVALID_PAGE_KEY' };
}
