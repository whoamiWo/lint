import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runTimelineEntries, type RunView } from '../src/run-history';
import { RecentOperations } from '../src/components/RecentOperations';

const now = new Date('2026-01-01T12:00:00.000Z');
const runs: RunView[] = [
  { id: 'r1', mode: 'apply', status: 'success', startedAt: '2026-01-01T11:58:00.000Z', finishedAt: null, summary: { writtenFiles: 2, files: ['a.md', 'b.md'] } },
  { id: 'r2', mode: 'apply', status: 'success', startedAt: '2026-01-01T11:00:00.000Z', finishedAt: null, summary: { kind: 'undo', undoneFiles: 1, files: ['a.md'] } },
  { id: 'r3', mode: 'apply', status: 'failed', startedAt: '2026-01-01T10:00:00.000Z', finishedAt: null, summary: {} },
];

describe('最近操作时间线', () => {
  it('把应用、撤销和失败转成中文条目并提取涉及页面', () => {
    const entries = runTimelineEntries(runs, now);
    expect(entries[0]).toMatchObject({ action: '应用变更', outcome: '涉及 2 个页面', ago: '2 分钟前', pages: ['a', 'b'], failed: false });
    expect(entries[1]).toMatchObject({ action: '撤销上次应用', outcome: '涉及 1 个页面', pages: ['a'] });
    expect(entries[2]).toMatchObject({ failed: true, outcome: '失败' });
  });

  it('收起时不显示条目，无记录时不渲染', () => {
    expect(renderToStaticMarkup(<RecentOperations runs={runs} onOpenPage={() => undefined} />)).not.toContain('打开 a');
    expect(renderToStaticMarkup(<RecentOperations runs={[]} onOpenPage={() => undefined} />)).toBe('');
  });
});
