import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SourceChangeBanner } from '../src/components/SourceChangeBanner';

describe('SourceChangeBanner', () => {
  it('提示条只给「预览变更」入口，不自动应用，也不出现内部术语', () => {
    const html = renderToStaticMarkup(
      <SourceChangeBanner
        changes={{ added: 1, modified: 1, deleted: 0 }}
        busy={false}
        onPreview={() => {}}
      />,
    );
    expect(html).toContain('2 处来源变更');
    expect(html).toContain('预览变更');
    expect(html).toContain('尚未写入');
    expect(html).not.toContain('pageKey');
    expect(html).not.toContain('contentHash');
  });

  it('没有变更时不渲染提示条', () => {
    const html = renderToStaticMarkup(
      <SourceChangeBanner
        changes={{ added: 0, modified: 0, deleted: 0 }}
        busy={false}
        onPreview={() => {}}
      />,
    );
    expect(html).toBe('');
  });
});
