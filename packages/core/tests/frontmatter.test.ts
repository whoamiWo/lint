import { describe, expect, it } from 'vitest';
import { parseFrontmatter } from '@lintwiki/core/markdown/frontmatter';

describe('frontmatter 解析', () => {
  it('解析顶层键值并返回正文起始位置', () => {
    const raw = ['---', 'title: 缓存决策', 'wiki_page: topics/cache', '---', '# 正文'].join('\n');
    const result = parseFrontmatter(raw);

    expect(result.data).toEqual({ title: '缓存决策', wiki_page: 'topics/cache' });
    expect(result.body).toBe('# 正文');
    expect(result.bodyStartLine).toBe(5);
    expect(result.closed).toBe(true);
  });

  it('支持 CRLF 与引号包裹的值', () => {
    const raw = ['---', 'title: "带引号"', "wiki_page: 'single'", '---', 'body'].join('\r\n');
    const result = parseFrontmatter(raw);

    expect(result.data.title).toBe('带引号');
    expect(result.data.wiki_page).toBe('single');
    expect(result.body).toBe('body');
  });

  it('没有 frontmatter 时返回空数据且不吞正文', () => {
    const raw = '# 标题\n\n正文\n';
    const result = parseFrontmatter(raw);

    expect(result.data).toEqual({});
    expect(result.body).toBe(raw);
    expect(result.bodyStartLine).toBe(1);
  });

  it('未闭合的 frontmatter 不当作元数据，避免误吞正文', () => {
    const raw = ['---', 'title: 未闭合', '# 标题'].join('\n');
    const result = parseFrontmatter(raw);

    expect(result.closed).toBe(false);
    expect(result.data).toEqual({});
    expect(result.body).toBe(raw);
  });

  it('忽略嵌套结构与注释行，不抛异常', () => {
    const raw = ['---', 'tags:', '  - a', '  - b', '# 注释', 'title: ok', '---', 'x'].join('\n');
    const result = parseFrontmatter(raw);

    expect(result.data.title).toBe('ok');
    expect(result.body).toBe('x');
  });

  it('数组形式的值折叠为逗号分隔字符串，便于后续映射', () => {
    const raw = ['---', 'tags: [a, b, c]', '---', 'x'].join('\n');
    expect(parseFrontmatter(raw).data.tags).toBe('a,b,c');
  });

  it('只在文件开头识别 frontmatter，正文中的 --- 分隔线不受影响', () => {
    const raw = ['# 标题', '---', 'title: 不是元数据', '---'].join('\n');
    const result = parseFrontmatter(raw);

    expect(result.data).toEqual({});
    expect(result.body).toBe(raw);
  });
});

describe('BOM 文件', () => {
  it('带 UTF-8 BOM 的文件也能解析 frontmatter', () => {
    // Windows 记事本/部分编辑器保存会带 BOM。
    // 回归：早期 return 在剥离 BOM 之前，带 BOM 的文件整段 frontmatter 被丢弃，
    // frontmatter 策略下所有来源都被判 unmapped。
    const raw = '\uFEFF' + ['---', 'wiki_page: topics/cache', '---', '# 正文'].join('\n');
    const result = parseFrontmatter(raw);

    expect(result.data.wiki_page).toBe('topics/cache');
    expect(result.body).toBe('# 正文');
    expect(result.closed).toBe(true);
  });

  it('带 BOM 的未闭合 frontmatter 不误当元数据', () => {
    const raw = '\uFEFF---\nwiki_page: topics/cache\n# 正文没有结束标记';
    const result = parseFrontmatter(raw);
    expect(result.closed).toBe(false);
    expect(result.body).toBe(raw);
    expect(result.data).toEqual({});
  });
});
