import { describe, expect, it } from 'vitest';
import { describePendingChanges, hasPendingSourceChanges, sameSourceChanges } from '../src/source-watch';

describe('自动发现来源变更', () => {
  it('没有变更时不打扰用户，有任意新增/修改/删除才提示', () => {
    expect(hasPendingSourceChanges({ added: 0, modified: 0, deleted: 0 })).toBe(false);
    expect(hasPendingSourceChanges({ added: 1, modified: 0, deleted: 0 })).toBe(true);
    expect(hasPendingSourceChanges({ added: 0, modified: 2, deleted: 0 })).toBe(true);
    expect(hasPendingSourceChanges({ added: 0, modified: 0, deleted: 1 })).toBe(true);
  });

  it('把待编译变化写成一句人话，明确尚未写入', () => {
    const text = describePendingChanges({ added: 2, modified: 1, deleted: 1 });
    expect(text).toContain('4 处来源变更');
    expect(text).toContain('2 个新增');
    expect(text).toContain('1 个已修改');
    expect(text).toContain('1 个已删除');
    expect(text).toContain('尚未写入');
  });

  it('没有变更时文案不声称有待编译内容', () => {
    expect(describePendingChanges({ added: 0, modified: 0, deleted: 0 })).toContain('没有待编译的变化');
  });

  it('轮询结果没变时复用旧对象，避免无意义重渲染', () => {
    const previous = { added: 1, modified: 0, deleted: 0 };
    expect(sameSourceChanges(previous, { added: 1, modified: 0, deleted: 0 })).toBe(true);
    expect(sameSourceChanges(previous, { added: 1, modified: 1, deleted: 0 })).toBe(false);
    expect(sameSourceChanges(null, { added: 0, modified: 0, deleted: 0 })).toBe(false);
  });
});
