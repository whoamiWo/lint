import { describe, expect, it } from 'vitest';
import { extractLinks, normalizeLinkTarget } from '@lintwiki/core/markdown/links';

describe('链接提取（remark AST，只读）', () => {
  it('提取 wikilink 并给出行号', () => {
    const raw = ['# 标题', '', '参见 [[topics/cache]]。', '以及 [[topics/auth|鉴权说明]]。'].join('\n');
    const links = extractLinks(raw);

    expect(links).toEqual([
      { kind: 'wiki', target: 'topics/cache', line: 3 },
      { kind: 'wiki', target: 'topics/auth', line: 4 },
    ]);
  });

  it('提取标准 Markdown 链接并区分外链', () => {
    const raw = ['[内部](./topics/cache.md)', '[外部](https://example.com)', '[锚点](#section)'].join('\n');
    const links = extractLinks(raw);

    expect(links).toEqual([
      { kind: 'link', target: 'topics/cache', line: 1 },
      { kind: 'external', target: 'https://example.com', line: 2 },
      { kind: 'anchor', target: '#section', line: 3 },
    ]);
  });

  it('mailto、tel、ftp 等 URI scheme 都不是 Wiki 内链', () => {
    const links = extractLinks('[mail](mailto:a@example.com) [tel](tel:+123) [ftp](ftp://example.com/a)');
    expect(links.map((link) => link.kind)).toEqual(['external', 'external', 'external']);
  });

  it('跳过行内代码与 fenced 代码块内的链接', () => {
    const raw = [
      '正文 `[[not/a/link]]` 结束。',
      '```md',
      '[[also/not]]',
      '```',
      '真实 [[real/one]]',
    ].join('\n');
    const links = extractLinks(raw);

    expect(links).toEqual([{ kind: 'wiki', target: 'real/one', line: 5 }]);
  });

  it('归一化为空的 wikilink 目标不进结果', () => {
    // 回归：[[C:foo]] 归一化后是空串却仍被 push，引擎判 resolves=false，
    // 页面被误报「链接指向了不存在的页面」。
    const links = extractLinks('参见 [[C:foo]]。');
    expect(links.filter((link) => link.target === '')).toEqual([]);
    expect(links).toEqual([]);
  });

  it('同一行多个 wikilink 都记录', () => {
    const raw = '[[a]] 和 [[b]] 都指向不同页面';
    expect(extractLinks(raw).map((link) => link.target)).toEqual(['a', 'b']);
  });

  it('normalizeLinkTarget 归一化相对路径与扩展名', () => {
    expect(normalizeLinkTarget('./topics/cache.md')).toBe('topics/cache');
    // 前缀的 '..' 必须保留：调用方还要按页面目录再归一，提前吃掉会误判断链。
    expect(normalizeLinkTarget('../topics/cache.md')).toBe('../topics/cache');
    expect(normalizeLinkTarget('topics/cache#section')).toBe('topics/cache');
    expect(normalizeLinkTarget('topics/cache')).toBe('topics/cache');
    expect(normalizeLinkTarget('C:\\abs\\x.md')).toBe('');
    expect(normalizeLinkTarget('C:/abs/x.md')).toBe('')
  });

  it('不修改输入，不产生序列化输出', () => {
    const raw = '*列表* 与 __强调__ 与 [[t]]';
    const before = Buffer.from(raw);
    extractLinks(raw);
    expect(Buffer.from(raw).compare(before)).toBe(0);
  });
});
