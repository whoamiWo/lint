import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownView } from '../src/components/MarkdownView';

const content = [
  '# 缓存策略',
  '',
  '<!-- wiki:auto:start key=entries -->',
  '- 第一条见 [[发布流程|发布步骤]]',
  '- 第二条见 [[还没写]]',
  '<!-- wiki:auto:end key=entries -->',
  '',
  '外部链接 [示例](https://example.com) 与危险链接 [点我](javascript:alert(1))。',
  '',
  '<script>alert(1)</script>',
].join('\n');

describe('MarkdownView 渲染', () => {
  const html = renderToStaticMarkup(
    <MarkdownView
      content={content}
      pageKey="缓存策略"
      knownPageKeys={['发布流程']}
      onOpenPage={() => {}}
    />,
  );

  it('渲染标题与已存在的内部链接按钮', () => {
    expect(html).toContain('缓存策略');
    expect(html).toContain('发布步骤');
    expect(html).toContain('<button');
    expect(html).toContain('外部链接');
  });

  it('断链显示为不可点击提示，不渲染成按钮', () => {
    expect(html).toContain('还没写');
    expect((html.match(/<button/g) ?? []).length).toBe(1);
  });

  it('不显示自动生成标记，不执行危险协议，原始 HTML 被转义', () => {
    expect(html).not.toContain('wiki:auto');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
