import type { PageSummary } from './api';

export interface PageGroup {
  /** 目录前缀，根目录为 ''。 */
  directory: string;
  label: string;
  pages: PageSummary[];
}

/** 按目录分组、按名称排序，便于左侧目录栏浏览；根目录排在最前。 */
export function groupPages(pages: readonly PageSummary[], filter = ''): PageGroup[] {
  const needle = filter.trim().toLowerCase();
  const filtered = needle
    ? pages.filter((page) => `${page.pageKey} ${page.path}`.toLowerCase().includes(needle))
    : [...pages];
  const map = new Map<string, PageSummary[]>();
  for (const page of filtered) {
    const slash = page.pageKey.lastIndexOf('/');
    const directory = slash >= 0 ? page.pageKey.slice(0, slash) : '';
    const list = map.get(directory) ?? [];
    list.push(page);
    map.set(directory, list);
  }
  return [...map.entries()]
    .sort(([left], [right]) => (left === '' ? -1 : right === '' ? 1 : left.localeCompare(right, 'zh-CN')))
    .map(([directory, items]) => ({
      directory,
      label: directory === '' ? '根目录' : directory,
      pages: items.sort((left, right) => left.pageKey.localeCompare(right.pageKey, 'zh-CN')),
    }));
}

/** 判断是否可以显示「一键示例」引导：还没有任何来源，或还没有任何页面。 */
export function showEmptyWorkspaceGuide(totals: { sources?: number; pages?: number } | undefined, pageCount: number): boolean {
  const sources = totals?.sources ?? 0;
  return sources === 0 || pageCount === 0;
}
