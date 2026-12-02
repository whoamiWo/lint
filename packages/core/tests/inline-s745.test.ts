import { describe, expect, it } from 'vitest';
import { stripInlineMarkdown } from '../src/markdown/inline';

describe('stripInlineMarkdown：只剥成对的强调，不吃标识符', () => {
  it('纯文本里的下划线原样保留（snake_case 不是强调）', () => {
    expect(stripInlineMarkdown('使用 snake_case 命名法')).toBe('使用 snake_case 命名法');
    expect(stripInlineMarkdown('变量 foo_bar_baz 很重要')).toBe('变量 foo_bar_baz 很重要');
  });

  it('词内星号与孤立标记保留', () => {
    expect(stripInlineMarkdown('a*b and c*d')).toBe('a*b and c*d');
    expect(stripInlineMarkdown('2 * 3 = 6')).toBe('2 * 3 = 6');
    expect(stripInlineMarkdown('*')).toBe('*');
  });

  it('成对强调仍然剥掉标记', () => {
    expect(stripInlineMarkdown('这是 **重点** 内容')).toBe('这是 重点 内容');
    expect(stripInlineMarkdown('*斜体* 与 _下划线强调_')).toBe('斜体 与 下划线强调');
    expect(stripInlineMarkdown('**粗体**')).toBe('粗体');
  });

  it('链接与行内代码仍然受保护', () => {
    expect(stripInlineMarkdown('[[a_page]]')).toBe('[[a_page]]');
    expect(stripInlineMarkdown('[链接](https://example.com/x_y)')).toBe('[链接](https://example.com/x_y)');
    expect(stripInlineMarkdown('`snake_case`')).toBe('snake_case');
  });
});
