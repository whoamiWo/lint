import { describe, expect, it } from 'vitest';
import { blockChangeSummary, buildDiffPreview } from '../src/plan-diff';

describe('计划 diff 折叠预览', () => {
  it('只保留变更行前后各一行上下文，其余折叠为省略提示并可统计行数', () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({
      kind: index === 5 ? 'add' : 'context',
      text: `line ${index + 1}`,
    }));
    const preview = buildDiffPreview(rows);
    // 保留第 5、6、7 行（索引 4、5、6），其余 9 行折叠为前、后两段省略
    expect(preview.omittedTotal).toBe(9);
    expect(preview.hasMore).toBe(true);
    expect(preview.rows.filter((row) => row.kind === 'omitted').map((row) => row.omitted)).toEqual([4, 5]);
  });

  it('无 add/remove 时展示前 12 行并标记剩余行数；无变化时明确提示', () => {
    const contextRows = Array.from({ length: 15 }, (_, index) => ({ kind: 'context', text: `c${index}` }));
    expect(buildDiffPreview(contextRows).omittedTotal).toBe(3);
    expect(blockChangeSummary('noop', 0, 0)).toBe('内容无变化');
    expect(blockChangeSummary('write', 2, 1)).toBe('新增 2 行、删除 1 行');
    expect(blockChangeSummary('write', 3, 0)).toBe('新增 3 行');
  });
});
