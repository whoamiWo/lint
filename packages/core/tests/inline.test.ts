import { describe, expect, it } from 'vitest';
import { normalizeForComparison, stripInlineMarkdown } from '../src/markdown/inline';

describe('行内标记处理', () => {
  it('去掉强调与行内代码', () => {
    expect(stripInlineMarkdown('**加粗**与*斜体*与`代码`')).toBe('加粗与斜体与代码');
  });

  it('保留 wiki 链接与 Markdown 链接结构', () => {
    // 链接是语义结构而非装饰：剥成纯文本会让页面互链失效、断链检查失效。
    expect(stripInlineMarkdown('见 [[手册]]')).toBe('见 [[手册]]');
    expect(stripInlineMarkdown('见 [[a/b|别名]]')).toBe('见 [[a/b|别名]]');
    expect(stripInlineMarkdown('见 [文字](https://example.com)')).toBe('见 [文字](https://example.com)');
  });

  it('链接目标里的下划线/星号是标识符，不能被当成强调标记删掉', () => {
    // 回归：字符级 replace(/[*_`]/g) 把 [[a_page]] 变成 [[apage]]、
    // https://example.com/x_y 变成 /xy，写进页面即成死链。
    expect(stripInlineMarkdown('见 [[a_page]]')).toBe('见 [[a_page]]');
    expect(stripInlineMarkdown('见 [[a_page|缓存_说明]]')).toBe('见 [[a_page|缓存_说明]]');
    expect(stripInlineMarkdown('见 [外部](https://example.com/x_y)')).toBe('见 [外部](https://example.com/x_y)');
    expect(stripInlineMarkdown('`snake_case` 与 `a*b`')).toBe('snake_case 与 a*b');
  });

  it('比较用的归一化：去行首列表符号、去标记、折叠空白', () => {
    expect(normalizeForComparison('- 使用 **Redis** 缓存。')).toBe('使用 Redis 缓存。');
    expect(normalizeForComparison('1. 第一步\n2. 第二步')).toBe('第一步 第二步');
    expect(normalizeForComparison('  多个   空格  ')).toBe('多个 空格');
  });

  it('归一化不吞掉正文里的连字符与数字', () => {
    // 行首的 - 与 1. 是版面；正文中的保留。
    expect(normalizeForComparison('缓存过期时间为 10-15 分钟')).toBe('缓存过期时间为 10-15 分钟');
  });

  it('行内代码内部保留字符，只去掉反引号', () => {
    expect(stripInlineMarkdown('`a_b`')).toBe('a_b');
    expect(stripInlineMarkdown('前缀 `**不是加粗**` 后缀')).toBe('前缀 **不是加粗** 后缀');
  });

  it('空输入得到空串', () => {
    expect(stripInlineMarkdown('')).toBe('');
    expect(normalizeForComparison('   ')).toBe('');
  });
});
