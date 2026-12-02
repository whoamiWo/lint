import { describe, expect, it } from 'vitest';
import { extractEntries } from '@lintwiki/core/synth/local-deterministic';
import { renderEntries, renderPageSkeleton, renderSummary } from '@lintwiki/core/page/render';

describe('local-deterministic 合成', () => {
  it('只抽取二级标题下列表项并保留原始行号', () => {
    const raw = [
      '---',
      'title: 缓存决策',
      'wiki_page: topics/cache',
      '---',
      '# 缓存决策',
      '',
      '## 决定',
      '- 使用本地缓存。',
      '- 缓存过期时间为 10 分钟。',
      '',
      '正文不抽取。',
      '',
      '## 例外',
      '* 敏感内容不缓存。',
      '1. 有序列表也算要点（S7.45 补齐）。',
    ].join('\n');
    const result = extractEntries({ relativePath: 'adr/cache.md', raw });

    expect(result.title).toBe('缓存决策');
    expect(result.entries).toEqual([
      { text: '使用本地缓存。', line: 8 },
      { text: '缓存过期时间为 10 分钟。', line: 9 },
      { text: '敏感内容不缓存。', line: 14 },
      { text: '有序列表也算要点（S7.45 补齐）。', line: 15 },
    ]);
  });

  it('不抽取 frontmatter 和 fenced code block 内的列表', () => {
    const raw = [
      '---',
      'title: T',
      'items:',
      '  - frontmatter item',
      '---',
      '## 正文',
      '```md',
      '- fake',
      '```',
      '- real',
    ].join('\n');
    // 缩进代码块里的伪列表项同样不抽（S7.45）。
    // 缩进代码块里的「伪列表项」：缩进代码块整体不进入要点区。
    // 注意：LintWiki 约定缩进的列表项是嵌套列表（不是代码），
    // 所以这里用真正的代码行（非列表语法）验证代码块状态机。
    const withIndentedCode = `${raw}

    code line
    - indented code
`;
    expect(extractEntries({ relativePath: 'a.md', raw: withIndentedCode }).entries).toEqual([{ text: 'real', line: 10 }]);
  });

  it('支持四空格缩进列表，跳过空条目和超长条目', () => {
    const raw = ['## 列表', '    - 缩进项', '-   ', `- ${'x'.repeat(3000)}`].join('\n');
    const result = extractEntries({ relativePath: 'a.md', raw }, { maxEntryLength: 100 });
    expect(result.entries).toEqual([{ text: '缩进项', line: 2 }]);
  });

  it('同一输入输出稳定且可限制条目数', () => {
    const raw = ['## 要点', '- A', '- B', '- C'].join('\n');
    const a = extractEntries({ relativePath: 'a.md', raw }, { maxEntries: 2 });
    const b = extractEntries({ relativePath: 'a.md', raw }, { maxEntries: 2 });
    expect(a).toEqual(b);
    expect(a.entries).toHaveLength(2);
    expect(a.truncated).toBe(true);
  });

  it('渲染的条目包含来源路径与行号', () => {
    const rendered = renderEntries('adr/cache.md', [
      { text: '使用本地缓存。', line: 8 },
      { text: '10 分钟过期。', line: 9 },
    ]);
    expect(rendered).toBe('- 使用本地缓存。（来源：`adr/cache.md:8`）\n- 10 分钟过期。（来源：`adr/cache.md:9`）\n');
  });

  it('summary 与新页面骨架包含成对自动区块标记', () => {
    const summary = renderSummary('adr/cache.md', 2);
    expect(summary).toContain('adr/cache.md');
    expect(summary).toContain('2 条');

    const page = renderPageSkeleton({
      title: '缓存决策',
      summary,
      entries: '- 使用本地缓存。（来源：`adr/cache.md:8`）\n',
    });
    expect(page).toContain('<!-- wiki:auto:start key=summary -->');
    expect(page).toContain('<!-- wiki:auto:end key=summary -->');
    expect(page).toContain('<!-- wiki:auto:start key=entries -->');
    expect(page).toContain('<!-- wiki:auto:end key=entries -->');
  });
});

describe('BOM 文件的标题', () => {
  it('带 BOM 且没有 frontmatter 时仍能从一级标题取标题', () => {
    // 回归：parseFrontmatter 对「无 frontmatter」返回 body=原文（含 BOM），
    // extractEntries 扫描原文首行 `\uFEFF# 缓存决策` 匹配不到 /^#\s/，
    // 标题退回文件名，用户看到 cache 而不是「缓存决策」。
    const raw = '\uFEFF# 缓存决策\n\n## 要点\n- 使用 Redis 缓存。\n';
    const result = extractEntries({ relativePath: 'cache.md', raw });

    expect(result.title).toBe('缓存决策');
    expect(result.entries).toEqual([{ text: '使用 Redis 缓存。', line: 4 }]);
  });
});

describe('抽取保留链接结构', () => {
  it('wiki 链接不被剥成死文本，页面里仍可跳转', () => {
    // 回归：stripInlineMarkdown 把 [[手册]] 剥成「手册」，
    // 页面条目变成死文本，用户无法点击，LINK_BROKEN 对来源里的链接也完全失效。
    const raw = '# 部署\n\n## 要点\n- 详见 [[手册]]。\n';
    const result = extractEntries({ relativePath: 'deploy.md', raw });
    expect(result.entries[0]?.text).toBe('详见 [[手册]]。');
  });

  it('保留别名形式与 Markdown 链接，强调标记仍去掉', () => {
    const raw = '# A\n\n## 要点\n- 用 **Redis** 缓存，见 [[topics/cache|缓存说明]] 与 [外部](https://example.com)。\n';
    const result = extractEntries({ relativePath: 'a.md', raw });
    expect(result.entries[0]?.text).toBe('用 Redis 缓存，见 [[topics/cache|缓存说明]] 与 [外部](https://example.com)。');
  });

  it('链接带来源行号后，页面能被断链规则检查到', async () => {
    const raw = '# 部署\n\n## 要点\n- 详见 [[不存在页面]]。\n';
    const { entries } = extractEntries({ relativePath: 'deploy.md', raw });
    const { renderEntries } = await import('../src/page/render');
    const pageText = `# 部署\n\n<!-- wiki:auto:start key=entries -->\n${renderEntries('deploy.md', entries)}<!-- wiki:auto:end key=entries -->\n`;
    const { runLintOnPage } = await import('../src/lint/engine');
    const issues = runLintOnPage({ pageKey: 'deploy', pageText, knownPageKeys: new Set(['deploy']) });
    expect(issues.some((issue) => issue.ruleId === 'LINK_BROKEN')).toBe(true);
  });
});
