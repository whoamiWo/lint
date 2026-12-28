/**
 * 计划 diff 的展示纯逻辑：默认只把「改了哪几行 + 紧邻 1 行上下文」摆到眼前，
 * 未改动的长段落折叠成一行省略提示；用户仍可一键展开完整 diff。
 */
export interface DiffRow {
  kind: string;
  text: string;
}

export interface DiffPreviewRow {
  kind: string;
  text: string;
  omitted?: number;
}

export interface DiffPreview {
  rows: DiffPreviewRow[];
  /** 省略掉的上下文行数（0 表示没有折叠）。 */
  omittedTotal: number;
  hasMore: boolean;
}

export function buildDiffPreview(rows: readonly DiffRow[]): DiffPreview {
  const keep = new Set<number>();
  rows.forEach((row, index) => {
    if (row.kind === 'add' || row.kind === 'remove') {
      for (const neighbor of [index - 1, index, index + 1]) {
        if (neighbor >= 0 && neighbor < rows.length) keep.add(neighbor);
      }
    }
  });

  // 如果整个区块没有任何 add/remove（例如新建页整块都是 add 之外的奇怪结构），至少展示前 12 行。
  const indexes = [...keep].sort((a, b) => a - b);
  if (indexes.length === 0 && rows.length > 0) {
    const head = rows.slice(0, 12);
    return {
      rows: head,
      omittedTotal: Math.max(0, rows.length - 12),
      hasMore: rows.length > 12,
    };
  }

  const out: DiffPreview['rows'] = [];
  let previous = -1;
  for (const index of indexes) {
    if (previous === -1 && index > 0) {
      out.push({ kind: 'omitted', text: '', omitted: index });
    } else if (previous !== -1 && index > previous + 1) {
      out.push({ kind: 'omitted', text: '', omitted: index - previous - 1 });
    }
    out.push(rows[index] as DiffRow);
    previous = index;
  }
  if (previous !== -1 && previous < rows.length - 1) {
    out.push({ kind: 'omitted', text: '', omitted: rows.length - 1 - previous });
  }
  const omittedTotal = out.reduce((sum, row) => sum + (row.omitted ?? 0), 0);
  return { rows: out, omittedTotal, hasMore: omittedTotal > 0 };
}

/** 空页面或纯新建页面给出更直白的说明，而不是让用户盯着一堆 `+`。 */
export function blockChangeSummary(_action: string, added: number, removed: number): string {
  if (added === 0 && removed === 0) return '内容无变化';
  if (removed === 0) return `新增 ${added} 行`;
  if (added === 0) return `删除 ${removed} 行`;
  return `新增 ${added} 行、删除 ${removed} 行`;
}
