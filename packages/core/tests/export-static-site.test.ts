import { describe, expect, it } from 'vitest';
import { renderStaticSite, pageHtmlFileName } from '../src/export/static-site.js';

describe('静态站点导出渲染', () => {
  it('生成目录索引与各页面 HTML，并重写 [[内部链接]]', () => {
    const site = renderStaticSite([
      { pageKey: '架构总览', markdown: '# 架构总览\n\n详见 [[模块A|核心模块]]，以及 [[不存在的页]]。\n' },
      { pageKey: '模块A', markdown: '# 模块 A\n\n- 要点 1\n- 要点 2\n' },
    ]);
    expect([...site.files.map((file) => file.relativePath)].sort()).toEqual(['index.html', '架构总览.html', '模块A.html'].sort());
    const index = site.files[0]!.content;
    expect(index).toContain('href="模块A.html"');
    expect(index).toContain('href="架构总览.html"');
    const overview = site.files.find((file) => file.relativePath === '架构总览.html')!.content;
    expect(overview).toContain('href="模块A.html">核心模块</a>');
    expect(overview).toContain('class="missing"');
    expect(overview).not.toContain('href="#');
    expect(overview).toContain('href="index.html"');
  });

  it('不输出原始 HTML/script、javascript 链接或 wiki:auto 注释，CSP 禁止外部资源', () => {
    const site = renderStaticSite([
      {
        pageKey: '安全',
        markdown: [
          '---',
          'title: t',
          '---',
          '',
          '<script>alert(1)</script>',
          '<img src=x onerror=alert(2)>',
          '',
          '<!-- wiki:auto:start block=summary -->',
          '',
          '## 摘要',
          '',
          '正文 [坏链接](javascript:alert(3)) 与 [外链](https://example.com)',
          '',
          '<!-- wiki:auto:end -->',
          '',
        ].join('\n'),
      },
    ]);
    const html = site.files.find((file) => file.relativePath === '安全.html')!.content;
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('wiki:auto:');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('href="https://example.com/"');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain('---');
  });

  it('文件名去掉目录分隔符与非法字符，链接指向 .md 时也能匹配导出页', () => {
    expect(pageHtmlFileName('topic/sub:topic?')).toBe('topic-sub-topic.html');
    const site = renderStaticSite([
      { pageKey: 'A/B', markdown: '# A\n' },
      { pageKey: 'C', markdown: '[去 A](A/B.md)\n' },
    ]);
    expect(site.files.find((file) => file.relativePath === 'C.html')!.content).toContain('href="A-B.html"');
  });
});
