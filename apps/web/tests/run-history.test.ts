import { describe, expect, it } from 'vitest';
import { describeLastRun, type RunView } from '../src/run-history';

const now = new Date('2026-01-01T12:00:00.000Z');

function run(overrides: Partial<RunView> = {}): RunView {
  return {
    id: 'r1',
    mode: 'apply',
    status: 'success',
    startedAt: '2026-01-01T11:58:00.000Z',
    finishedAt: '2026-01-01T11:58:05.000Z',
    summary: { writtenFiles: 2 },
    ...overrides,
  };
}

describe('运行历史文案', () => {
  it('显示上次应用的时间与写入数量', () => {
    // 回归：status.recentRuns 一直在接口里，界面从不显示，
    // 用户无法知道「上次应用是什么时候、成了没有」。
    const text = describeLastRun([run()], now);
    expect(text).toBe('2 分钟前应用了变更，写入 2 个页面');
  });

  it('失败时明确说是失败', () => {
    const text = describeLastRun(
      [run({ status: 'failed', summary: { message: '索引阶段出错' } })],
      now,
    );
    expect(text).toContain('失败');
    expect(text).not.toContain('应用了变更');
  });

  it('扫描记录用「扫描」措辞', () => {
    const text = describeLastRun([run({ mode: 'scan', summary: { scanned: 7 } })], now);
    expect(text).toContain('扫描');
  });

  it('刚刚完成时说「刚刚」', () => {
    const text = describeLastRun([run({ startedAt: '2026-01-01T11:59:40.000Z' })], now);
    expect(text).toContain('刚刚');
  });

  it('超过一天显示日期而不是小时数', () => {
    const text = describeLastRun([run({ startedAt: '2025-12-28T09:00:00.000Z' })], now);
    expect(text).toMatch(/12 月 28 日|2025-12-28/);
  });

  it('没有记录时不显示任何东西', () => {
    expect(describeLastRun([], now)).toBeUndefined();
    expect(describeLastRun(undefined, now)).toBeUndefined();
  });

  it('有多条时只描述最近一条', () => {
    const text = describeLastRun(
      [
        run({ id: 'new', startedAt: '2026-01-01T11:59:00.000Z', summary: { writtenFiles: 5 } }),
        run({ id: 'old', startedAt: '2026-01-01T10:00:00.000Z', summary: { writtenFiles: 1 } }),
      ],
      now,
    );
    expect(text).toContain('5 个页面');
  });
});
