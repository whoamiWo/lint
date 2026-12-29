import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusBar } from '../src/components/StatusBar';

describe('状态栏导出静态站点入口', () => {
  it('已初始化时显示导出按钮与导出结果提示；未初始化时不显示', () => {
    const html = renderToStaticMarkup(
      <StatusBar
        status={{ needsInit: false }}
        onRefresh={() => undefined}
        onExportStatic={() => undefined}
        onOpenExport={() => undefined}
        exportNotice="已导出 2 个页面到 export/index.html，可双击离线打开。"
      />,
    );
    expect(html).toContain('导出静态站点');
    expect(html).toContain('已导出 2 个页面');
    expect(html).toContain('打开 export 目录');

    const uninit = renderToStaticMarkup(
      <StatusBar status={{ needsInit: true }} onRefresh={() => undefined} onExportStatic={() => undefined} />,
    );
    expect(uninit).not.toContain('导出静态站点');
  });
});
