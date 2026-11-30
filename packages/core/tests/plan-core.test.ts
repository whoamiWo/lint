import { describe, expect, it } from 'vitest';
import { diffLines } from '@lintwiki/core/plan/diff';
import { classifyBlock } from '@lintwiki/core/plan/three-way';

describe('行级 diff', () => {
  it('统计新增与删除行数并给出摘要', () => {
    const before = 'a\nb\nc\n';
    const after = 'a\nB\nc\nd\n';
    const result = diffLines(before, after);

    expect(result.added).toBe(2);
    expect(result.removed).toBe(1);
    expect(result.unchanged).toBe(2);
    expect(result.rows.filter((row) => row.kind === 'add').map((row) => row.text)).toEqual(['B', 'd']);
  });

  it('完全相同时标记 identical 且零增删', () => {
    const result = diffLines('same\n', 'same\n');
    expect(result).toMatchObject({ added: 0, removed: 0, identical: true });
  });

  it('空内容与全新增不抛异常', () => {
    expect(diffLines('', 'x\ny\n')).toMatchObject({ added: 2, removed: 0, identical: false });
    expect(diffLines('x\n', '')).toMatchObject({ added: 0, removed: 1, identical: false });
  });
});

describe('三向判定', () => {
  const next = 'new\n';

  it('current 等于 baseline 时允许写入', () => {
    expect(classifyBlock({ baseline: 'old\n', current: 'old\n', next })).toBe('write');
  });

  it('current 已等于 next 时跳过', () => {
    expect(classifyBlock({ baseline: 'old\n', current: next, next })).toBe('noop');
  });

  it('用户手改过区块时不覆盖', () => {
    expect(classifyBlock({ baseline: 'old\n', current: 'manual edit\n', next })).toBe('conflict');
  });

  it('无 baseline 且页面已存在时不猜测，标记 unknown_baseline', () => {
    expect(classifyBlock({ baseline: undefined, current: 'anything\n', next })).toBe('unknown_baseline');
  });

  it('区块不存在时返回 missing，交给上层决定是否新建', () => {
    expect(classifyBlock({ baseline: 'old\n', current: null, next })).toBe('missing');
  });

  it('页面结构错误优先于其他判定', () => {
    expect(classifyBlock({ baseline: 'old\n', current: null, next, malformed: true })).toBe('malformed');
  });
});
