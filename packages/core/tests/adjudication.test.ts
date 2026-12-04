import { describe, expect, it } from 'vitest';
import { appendAdjudication, foldAdjudications, parseAdjudications } from '@lintwiki/core/adjudication/jsonl';
import type { AdjudicationEvent } from '@lintwiki/core/adjudication/types';

function event(overrides: Partial<AdjudicationEvent> = {}): AdjudicationEvent {
  return {
    id: 'e1',
    targetType: 'issue',
    targetKey: 'fp-1',
    decision: 'defer',
    actor: 'local-user',
    note: '',
    evidenceSnapshotHash: 'h1',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('裁决事件 JSONL', () => {
  it('追加后可按行解析，且保留原始顺序', () => {
    const lines = appendAdjudication('', event());
    const next = appendAdjudication(lines, event({ id: 'e2', decision: 'reject' }));
    const parsed = parseAdjudications(next);

    expect(parsed).toHaveLength(2);
    expect(parsed[1]?.decision).toBe('reject');
  });

  it('同一 target 以最后一条为准，历史保留', () => {
    const lines = [
      appendAdjudication('', event({ id: 'e1', decision: 'defer' })),
      appendAdjudication('', event({ id: 'e2', decision: 'accept' })),
    ].join('');

    expect(foldAdjudications(parseAdjudications(lines)).get('issue:fp-1')).toMatchObject({
      decision: 'accept',
      eventId: 'e2',
    });
  });

  it('不同 target 互不影响', () => {
    const lines = [
      appendAdjudication('', event({ id: 'e1', targetKey: 'fp-1', decision: 'accept' })),
      appendAdjudication('', event({ id: 'e2', targetKey: 'fp-2', decision: 'mute' })),
    ].join('');
    const folded = foldAdjudications(parseAdjudications(lines));

    expect(folded.get('issue:fp-1')?.decision).toBe('accept');
    expect(folded.get('issue:fp-2')?.decision).toBe('mute');
  });

  it('损坏行被安全跳过，不抛异常、不丢其他事件', () => {
    const lines = `${appendAdjudication('', event())}{ broken json\n`;
    expect(parseAdjudications(lines)).toHaveLength(1);
  });

  it('拒绝非法 payload 形状，避免读取端类型失真', () => {
    const valid = { text: '结论', sourcePath: 'a.md', startLine: 1, endLine: 2 };
    expect(parseAdjudications(`${JSON.stringify(event({
      targetType: 'claim', decision: 'accept',
      payload: { ...valid, startLine: 0 },
    }))}\n`)).toEqual([]);
    expect(parseAdjudications(`${JSON.stringify(event({
      targetType: 'claim', decision: 'accept',
      payload: { ...valid, endLine: 0 },
    }))}\n`)).toEqual([]);
    expect(parseAdjudications(`${JSON.stringify(event({
      targetType: 'claim', decision: 'accept',
      payload: { ...valid, sourcePath: '../outside.md' },
    }))}\n`)).toEqual([]);
    expect(parseAdjudications(`${JSON.stringify(event({
      targetType: 'claim', decision: 'accept', payload: valid,
    }))}\n`)).toHaveLength(1);
  });

  it('非法 legacyTargetKeys 不得污染折叠', () => {
    const invalid = { ...event(), legacyTargetKeys: [null, '', 42] };
    expect(parseAdjudications(`${JSON.stringify(invalid)}\n`)).toEqual([]);
  });

  it('空日志解析为空数组', () => {
    expect(parseAdjudications('')).toEqual([]);
  });

  it('证据变化时标记 stale，用于重新打开', () => {
    const folded = foldAdjudications([event({ decision: 'reject', evidenceSnapshotHash: 'h1' })]);
    const entry = folded.get('issue:fp-1');
    expect(entry?.evidenceSnapshotHash).toBe('h1');
    expect(entry?.evidenceChanged('h2')).toBe(true);
    expect(entry?.evidenceChanged('h1')).toBe(false);
  });

  it('每条事件独立一行，便于 diff 与备份', () => {
    const lines = appendAdjudication(appendAdjudication('', event()), event({ id: 'e2' }));
    expect(lines.split('\n').filter((line) => line.length > 0)).toHaveLength(2);
    expect(lines.endsWith('\n')).toBe(true);
  });
});
