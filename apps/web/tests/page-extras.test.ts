import { describe, expect, it } from 'vitest';
import { groupLinks, summarizeTotals } from '../src/page-extras';

const links = [
  { kind: 'wiki', target: 'topics/cache', line: 3 },
  { kind: 'link', target: 'topics/auth', line: 5 },
  { kind: 'external', target: 'https://example.com', line: 7 },
  { kind: 'anchor', target: '#小节', line: 9 },
];

describe('页面详情里的链接与统计', () => {
  it('把内部链接与外部链接分开，锚点不单独占一块', () => {
    // 回归：PageView.links 接口一直返回，PageDetail 从不渲染，
    // 用户看不到这页链向哪些页面（Wiki 的核心关系）。
    const grouped = groupLinks(links);
    expect(grouped.internal.map((link) => link.target)).toEqual(['topics/cache', 'topics/auth']);
    expect(grouped.external.map((link) => link.target)).toEqual(['https://example.com']);
    expect(grouped.anchors).toBe(1);
  });

  it('没有链接时不返回空分组', () => {
    const grouped = groupLinks([]);
    expect(grouped.internal).toEqual([]);
    expect(grouped.external).toEqual([]);
    expect(grouped.anchors).toBe(0);
  });

  it('统计摘要说清来源与页面数量', () => {
    const text = summarizeTotals({ sources: 12, pages: 30, issues: 3, muted: 1, resolved: 2 });
    expect(text).toContain('12 个来源');
    expect(text).toContain('30 个页面');
  });

  it('没有数据时不编造', () => {
    expect(summarizeTotals(undefined)).toBeUndefined();
    expect(summarizeTotals({})).toBeUndefined();
  });
});
