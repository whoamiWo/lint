import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IssueList } from '../src/components/IssueList';
import { emptySearchAdvice, pushRecentQuery, SEARCH_DEBOUNCE_MS, SearchPanel } from '../src/components/SearchPanel';

describe('搜索体验增强', () => {
  it('防抖间隔合理，历史去重置顶且最多保留 6 条', () => {
    expect(SEARCH_DEBOUNCE_MS).toBeGreaterThanOrEqual(200);
    expect(SEARCH_DEBOUNCE_MS).toBeLessThanOrEqual(1000);
    expect(pushRecentQuery(['Redis', '缓存'], '缓存')).toEqual(['缓存', 'Redis']);
    expect(pushRecentQuery(['a', 'b', 'c', 'd', 'e', 'f'], 'g')).toHaveLength(6);
    expect(pushRecentQuery([], '   ')).toEqual([]);
  });

  it('多词无结果时给出精简关键词建议', () => {
    expect(emptySearchAdvice('缓存 过期 策略')).toContain('一个核心词');
    expect(emptySearchAdvice('缓存')).not.toContain('一个核心词');
  });

  it('初始渲染正常输出搜索框', () => {
    const html = renderToStaticMarkup(<SearchPanel busy={false} onSearch={async () => []} onOpen={() => {}} />);
    expect(html).toContain('搜索 Wiki');
  });
});

describe('问题清零正反馈', () => {
  it('没有问题时给出鼓励与下一步建议', () => {
    const html = renderToStaticMarkup(<IssueList issues={[]} onSelect={() => {}} />);
    expect(html).toContain('没有待处理问题');
    expect(html).toContain('问题已清零');
    expect(html).toContain('继续往 sources/ 添加笔记');
  });
});
