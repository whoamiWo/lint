import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SourceSnippetDrawer } from '../src/components/SourceSnippetDrawer';

const snippet = {
  path: 'notes/a.md',
  line: 3,
  startLine: 1,
  endLine: 5,
  totalLines: 9,
  lines: [
    { number: 1, text: '# A', current: false },
    { number: 2, text: '', current: false },
    { number: 3, text: '目标行', current: true },
    { number: 4, text: '下一行', current: false },
  ],
};

describe('SourceSnippetDrawer', () => {
  it('显示来源路径、目标行高亮与外部打开入口', () => {
    const html = renderToStaticMarkup(
      <SourceSnippetDrawer
        state={{ sourcePath: 'notes/a.md', line: 3, loading: false, snippet }}
        onClose={() => {}}
        onOpenExternal={() => {}}
      />,
    );
    expect(html).toContain('来源片段');
    expect(html).toContain('notes/a.md:3');
    expect(html).toContain('目标行');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('第 1–5 行，共 9 行');
    expect(html).toContain('用系统编辑器打开');
    expect(html).not.toContain('pageKey');
    expect(html).not.toContain('blockKey');
  });

  it('加载中与读取失败都保留外部打开入口', () => {
    const loading = renderToStaticMarkup(
      <SourceSnippetDrawer
        state={{ sourcePath: 'notes/a.md', line: 3, loading: true }}
        onClose={() => {}}
        onOpenExternal={() => {}}
      />,
    );
    expect(loading).toContain('正在读取来源…');
    expect(loading).toContain('用系统编辑器打开');

    const failed = renderToStaticMarkup(
      <SourceSnippetDrawer
        state={{ sourcePath: 'notes/a.md', line: 3, loading: false, error: '来源文件不存在。' }}
        onClose={() => {}}
        onOpenExternal={() => {}}
      />,
    );
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('来源文件不存在。');
    expect(failed).toContain('用系统编辑器打开');
  });
});

describe('SourceSnippetDrawer 交互细节', () => {
  it('关闭按钮带有 Esc 提示文案', () => {
    const html = renderToStaticMarkup(
      <SourceSnippetDrawer
        state={{ sourcePath: 'notes/a.md', loading: false, snippet }}
        onClose={() => {}}
        onOpenExternal={() => {}}
      />,
    );
    expect(html).toContain('关闭抽屉（Esc）');
  });
});
