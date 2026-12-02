import { describe, expect, it } from 'vitest';
import { encodeCodeSpan, parseSourceAnnotation } from '../src/markdown/source-ref';
import { renderEntries, renderSummary } from '../src/page/render';

describe('来源标注编码/解析成对（S7.45）', () => {
  it('普通路径 round-trip', () => {
    expect(parseSourceAnnotation('- 要点（来源：`a.md:7`）')).toEqual({
      text: '要点',
      sourcePath: 'a.md',
      line: 7,
      accepted: false,
    });
  });

  it('含 ] 与 | 的路径还原', () => {
    expect(parseSourceAnnotation('- 要点（来源：`a\\]b\\|c.md:3`）')?.sourcePath).toBe('a]b|c.md');
  });

  it('路径含反引号时 code span 不被提前闭合', () => {
    const rendered = renderEntries('docs/a`b.md', [{ text: '一条要点', line: 7 }]);
    const parsed = parseSourceAnnotation(rendered);
    expect(parsed?.sourcePath).toBe('docs/a`b.md');
    expect(parsed?.line).toBe(7);
    expect(parsed?.text).toBe('一条要点');
  });

  it('连续两个反引号也能 round-trip', () => {
    const rendered = renderEntries('docs/a``b.md', [{ text: '一条', line: 3 }]);
    expect(parseSourceAnnotation(rendered)?.sourcePath).toBe('docs/a``b.md');
  });

  it('已接受后缀被识别', () => {
    expect(parseSourceAnnotation('- 要点（来源：`a.md:2` · 已接受）')?.accepted).toBe(true);
  });

  it('摘要行的路径同样被保护', () => {
    expect(renderSummary('a`b.md', 2)).toContain('a`b.md');
  });

  it('没有标注的行返回 undefined', () => {
    expect(parseSourceAnnotation('- 只是普通条目')).toBeUndefined();
    expect(parseSourceAnnotation('正文')).toBeUndefined();
  });
});
