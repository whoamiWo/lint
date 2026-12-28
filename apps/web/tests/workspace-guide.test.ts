import { describe, expect, it } from 'vitest';
import { issueKindLabel } from '../src/issue-labels';
import { groupPages, showEmptyWorkspaceGuide } from '../src/page-nav';
import { describeScanResult } from '../src/source-status';
import type { PageSummary } from '../src/api';

const pages: PageSummary[] = [
  { pageKey: 'b', path: 'b.md', updatedAt: '2026-01-01T00:00:00Z' },
  { pageKey: 'a', path: 'a.md', updatedAt: '2026-01-01T00:00:00Z' },
  { pageKey: 'topics/cache', path: 'topics/cache.md', updatedAt: '2026-01-01T00:00:00Z' },
];

describe('问题类型标签', () => {
  it('已知规则映射为中文且不包含大写下划线 ID；未知规则兜底为人话', () => {
    expect(issueKindLabel('LINK_BROKEN')).toBe('链接失效');
    expect(issueKindLabel('PAGE_NOT_COMPILED')).toBe('页面待更新');
    expect(issueKindLabel('SOME_FUTURE_RULE')).toBe('待检查项');
    for (const id of ['LINK_BROKEN', 'AUTO_BLOCK_CONFLICT', 'UNKNOWN']) {
      expect(issueKindLabel(id)).not.toContain('_');
    }
  });
});

describe('页面分组导航', () => {
  it('按目录分组、根目录优先、页内按键排序，并支持筛选', () => {
    const groups = groupPages(pages);
    expect(groups.map((group) => group.directory)).toEqual(['', 'topics']);
    expect(groups[0]?.pages.map((item) => item.pageKey)).toEqual(['a', 'b']);
    expect(groupPages(pages, 'cache')).toHaveLength(1);
    expect(groupPages(pages, '不存在的词')).toEqual([]);
  });
});

describe('空工作区引导与检查来源文案', () => {
  it('没有来源或还没有页面时展示一键示例引导，正常后隐藏', () => {
    expect(showEmptyWorkspaceGuide({ sources: 0, pages: 0 }, 0)).toBe(true);
    expect(showEmptyWorkspaceGuide({ sources: 3, pages: 0 }, 0)).toBe(true);
    expect(showEmptyWorkspaceGuide({ sources: 3, pages: 2 }, 2)).toBe(false);
  });

  it('把扫描汇总翻译成人话并指引去预览，而不是承诺已写入', () => {
    expect(describeScanResult({ scanned: 3, added: 0, modified: 0, deleted: 0 })).toContain('没有发现待编译的变化');
    const changed = describeScanResult({ scanned: 5, added: 2, modified: 1, deleted: 1 });
    expect(changed).toContain('2 个新增');
    expect(changed).toContain('1 个已修改');
    expect(changed).toContain('1 个已删除');
    expect(changed).toContain('预览变更');
  });
});
