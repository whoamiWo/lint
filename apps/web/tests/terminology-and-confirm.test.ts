import { describe, expect, it } from 'vitest';
import { blockKeyLabel, issueLocationText, issueLocationTitle } from '../src/block-labels';
import { batchConfirmTransition } from '../src/issue-batch';

describe('区块与位置文案去内部化', () => {
  it('summary/entries 显示为摘要/条目，未知 key 原样兜底', () => {
    expect(blockKeyLabel('summary')).toBe('摘要');
    expect(blockKeyLabel('entries')).toBe('条目');
    expect(blockKeyLabel('custom')).toBe('custom');
  });

  it('位置正文不出现 blockKey 原值，title 保留原始内部位置', () => {
    expect(issueLocationText('cache', 'entries', 12)).toBe('cache · 条目 第 12 行');
    expect(issueLocationText('cache', 'summary', 2)).toBe('cache · 摘要 第 2 行');
    expect(issueLocationText('cache', null, 3)).toBe('cache 第 3 行');
    expect(issueLocationTitle('cache', 'entries', 12)).toBe('cache · entries:12');
  });
});

describe('批量二次确认状态流转', () => {
  it('第一次点只进入确认态，再点同一按钮才执行', () => {
    expect(batchConfirmTransition(null, { type: 'button', decision: 'accept' })).toEqual({ confirming: 'accept', run: false });
    expect(batchConfirmTransition('accept', { type: 'button', decision: 'accept' })).toEqual({ confirming: null, run: true });
  });

  it('点另一个批量按钮只切换确认目标，不执行', () => {
    expect(batchConfirmTransition('accept', { type: 'button', decision: 'mute' })).toEqual({ confirming: 'mute', run: false });
  });

  it('点击确认区外、调整勾选或按 Esc 都取消确认且不执行', () => {
    for (const event of [{ type: 'outside' as const }, { type: 'selection-changed' as const }, { type: 'escape' as const }]) {
      expect(batchConfirmTransition('accept', event)).toEqual({ confirming: null, run: false });
    }
  });
});
