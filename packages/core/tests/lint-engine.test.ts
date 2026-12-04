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
    // evidence 会直接展示给用户，不能带内部错误码（UNCLOSED 等）。
    expect(malformed?.evidence).toContain('结束标记');
    expect(malformed?.evidence).not.toContain('UNCLOSED');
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

describe('CRLF 行尾处理', () => {
  it('CRLF 空页面同样能报 EMPTY_PAGE（偏移不假设 LF）', () => {
    const lf = `# 空页\n\n${start('summary')}\n\n${end('summary')}\n\n${start('entries')}\n\n${end('entries')}\n`;
    const crlf = lf.replace(/\n/g, '\r\n');
    const issues = runLintOnPage({ pageKey: 'a', pageText: crlf, knownPageKeys: new Set(['a']) });
    expect(issues.some((issue) => issue.ruleId === 'EMPTY_PAGE')).toBe(true);
  });

  it('CRLF 页面里的人工内容不会被误认成空页', () => {
    const lf = `# 标题\n\n${start('summary')}\n来源：\`a.md\` · 1 条要点\n${end('summary')}\n\n${start('entries')}\n- x（来源：\`a.md:3\`）\n${end('entries')}\n\n## 人工笔记\n\n这里有内容。\n`;
    const crlf = lf.replace(/\n/g, '\r\n');
    const issues = runLintOnPage({ pageKey: 'a', pageText: crlf, knownPageKeys: new Set(['a']) });
    expect(issues.some((issue) => issue.ruleId === 'EMPTY_PAGE')).toBe(false);
  });

  it('CRLF 页面中 SOURCE_MISSING 的行号与 LF 一致', () => {
    const lf = page('- 没有来源的一句话');
    const crlf = lf.replace(/\n/g, '\r\n');
    const lfIssues = runLintOnPage({ pageKey: 'a', pageText: lf, knownPageKeys: new Set(['a']) });
    const crlfIssues = runLintOnPage({ pageKey: 'a', pageText: crlf, knownPageKeys: new Set(['a']) });
    const lfMissing = lfIssues.find((issue) => issue.ruleId === 'SOURCE_MISSING');
    const crlfMissing = crlfIssues.find((issue) => issue.ruleId === 'SOURCE_MISSING');
    expect(crlfMissing).toBeDefined();
    expect(crlfMissing?.line).toBe(lfMissing?.line);
  });
});

describe('链接解析不误报', () => {
  it('相对路径链接按所在页面目录解析', () => {
    // topics/a.md 里的 [见](sub/other.md) 指向 topics/sub/other.md。
    const issues = runLintOnPage({
      pageKey: 'topics/a',
      pageText: '- 见 [说明](sub/other.md)',
      knownPageKeys: new Set(['topics/a', 'topics/sub/other']),
    });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toEqual([]);
  });

  it('Obsidian 短链接按页面名匹配', () => {
    // [[cache]] 应匹配 topics/cache，否则所有短链接都会被误报。
    const issues = runLintOnPage({
      pageKey: 'topics/a',
      pageText: '- 见 [[cache]]',
      knownPageKeys: new Set(['topics/a', 'topics/cache']),
    });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toEqual([]);
  });

  it('普通 Markdown 相对链接不能借用其他目录的同名页面', () => {
    const issues = runLintOnPage({
      pageKey: 'a', pageText: '[x](b)', knownPageKeys: new Set(['a', 'docs/b']),
    });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toHaveLength(1);
  });

  it('根相对链接只按 Wiki 根解析', () => {
    const issues = runLintOnPage({
      pageKey: 'docs/a', pageText: '[x](/b)', knownPageKeys: new Set(['docs/a', 'docs/b']),
    });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toHaveLength(1);
  });

  it('真实断链仍然报出', () => {
    const issues = runLintOnPage({
      pageKey: 'topics/a',
      pageText: '- 见 [[missing]] 与 [说明](sub/missing.md)',
      knownPageKeys: new Set(['topics/a', 'topics/cache']),
    });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toHaveLength(2);
  });

  it('同名短链接匹配不掩盖带路径的断链', () => {
    const issues = runLintOnPage({
      pageKey: 'a',
      pageText: '- 见 [[missing/thing]] 与 [[thing]]',
      knownPageKeys: new Set(['a', 'other/thing']),
    });
    const broken = issues.filter((issue) => issue.ruleId === 'LINK_BROKEN');
    expect(broken).toHaveLength(1);
    expect(broken[0]?.evidence).toBe('missing/thing');
  });
});
