import { describe, expect, it } from 'vitest';
import { runLintOnPage } from '@lintwiki/core/lint/engine';

const start = (key: string) => `<!-- wiki:auto:start key=${key} -->`;
const end = (key: string) => `<!-- wiki:auto:end key=${key} -->`;

function page(body: string): string {
  return `# 标题\n\n${start('summary')}\n来源：\`a.md\` · 1 条要点\n${end('summary')}\n\n${start('entries')}\n${body}\n${end('entries')}\n`;
}

describe('L0 Lint 引擎', () => {
  it('标记损坏报告 AUTO_BLOCK_MALFORMED 并带行号', () => {
    const raw = `# 标题\n\n${start('entries')}\n- x\n`;
    const issues = runLintOnPage({ pageKey: 'a', pageText: raw, knownPageKeys: new Set(['a']) });

    const malformed = issues.find((issue) => issue.ruleId === 'AUTO_BLOCK_MALFORMED');
    expect(malformed?.severity).toBe('error');
    expect(malformed?.line).toBeGreaterThan(0);
    expect(malformed?.pageKey).toBe('a');
  });

  it('断链报告 LINK_BROKEN 并定位到链接所在行', () => {
    const raw = page('- 见 [[topics/missing]] 与 [[topics/exists]]');
    const issues = runLintOnPage({
      pageKey: 'a',
      pageText: raw,
      knownPageKeys: new Set(['a', 'topics/exists']),
    });

    const broken = issues.filter((issue) => issue.ruleId === 'LINK_BROKEN');
    expect(broken).toHaveLength(1);
    expect(broken[0]?.evidence).toContain('topics/missing');
    expect(broken[0]?.line).toBe(8);
    expect(broken[0]?.severity).toBe('error');
  });

  it('代码块内的链接不误报', () => {
    const raw = page('- ```\n  [[topics/missing]]\n  ```');
    const issues = runLintOnPage({ pageKey: 'a', pageText: raw, knownPageKeys: new Set(['a']) });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toEqual([]);
  });

  it('条目缺少来源标注时报告 SOURCE_MISSING', () => {
    const raw = page('- 没有任何出处的一句话');
    const issues = runLintOnPage({ pageKey: 'a', pageText: raw, knownPageKeys: new Set(['a']) });
    const missing = issues.find((issue) => issue.ruleId === 'SOURCE_MISSING');
    expect(missing?.severity).toBe('warning');
    expect(missing?.blockKey).toBe('entries');
  });

  it('有来源标注时不报告 SOURCE_MISSING', () => {
    const raw = page('- 有出处。（来源：`a.md:3`）');
    const issues = runLintOnPage({ pageKey: 'a', pageText: raw, knownPageKeys: new Set(['a']) });
    expect(issues.filter((issue) => issue.ruleId === 'SOURCE_MISSING')).toEqual([]);
  });

  it('空页面报告 EMPTY_PAGE，仅含标题与空区块也算空', () => {
    const raw = `# 空页\n\n${start('summary')}\n\n${end('summary')}\n\n${start('entries')}\n\n${end('entries')}\n`;
    const issues = runLintOnPage({ pageKey: 'a', pageText: raw, knownPageKeys: new Set(['a']) });
    expect(issues.some((issue) => issue.ruleId === 'EMPTY_PAGE')).toBe(true);
  });

  it('无 baseline 的区块报告 BLOCK_BASELINE_MISSING', () => {
    const issues = runLintOnPage({
      pageKey: 'a',
      pageText: page('- 有出处。（来源：`a.md:3`）'),
      knownPageKeys: new Set(['a']),
      baselineBlockKeys: new Set(),
    });
    expect(issues.filter((issue) => issue.ruleId === 'BLOCK_BASELINE_MISSING')).toHaveLength(2);
  });

  it('健康页面不产生任何 issue', () => {
    const issues = runLintOnPage({
      pageKey: 'a',
      pageText: page('- 有出处。（来源：`a.md:3`）'),
      knownPageKeys: new Set(['a']),
      baselineBlockKeys: new Set(['summary', 'entries']),
    });
    expect(issues).toEqual([]);
  });
});
