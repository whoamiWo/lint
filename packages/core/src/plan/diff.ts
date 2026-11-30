import type { DiffSummary } from './types.js';

/** LCS 行级 diff；对超大区块使用有界回退，避免 O(n*m) 内存。 */
export function diffLines(before: string, after: string, maxCells = 250_000): DiffSummary {
  if (before === after) {
    const lines = before.length === 0 ? [] : before.replace(/\n$/, '').split('\n');
    return {
      added: 0,
      removed: 0,
      unchanged: lines.length,
      identical: true,
      rows: lines.map((text) => ({ kind: 'context' as const, text })),
    };
  }

  const left = before.length === 0 ? [] : before.replace(/\n$/, '').split('\n');
  const right = after.length === 0 ? [] : after.replace(/\n$/, '').split('\n');

  if ((left.length + 1) * (right.length + 1) > maxCells) {
    return {
      added: right.length,
      removed: left.length,
      unchanged: 0,
      identical: false,
      rows: [
        ...left.map((text) => ({ kind: 'remove' as const, text })),
        ...right.map((text) => ({ kind: 'add' as const, text })),
      ],
    };
  }

  const table = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      const row = table[i];
      const nextRow = table[i + 1];
      if (!row || !nextRow) continue;
      row[j] = left[i] === right[j]
        ? (nextRow[j + 1] ?? 0) + 1
        : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }

  const rows: DiffSummary['rows'] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      rows.push({ kind: 'context', text: left[i] ?? '' });
      unchanged += 1;
      i += 1;
      j += 1;
      continue;
    }
    const current = table[i]?.[j] ?? 0;
    const deleteScore = table[i + 1]?.[j] ?? 0;
    const addScore = table[i]?.[j + 1] ?? 0;
    if (deleteScore >= addScore) {
      rows.push({ kind: 'remove', text: left[i] ?? '' });
      removed += 1;
      i += 1;
    } else {
      rows.push({ kind: 'add', text: right[j] ?? '' });
      added += 1;
      j += 1;
    }
    void current;
  }
  while (i < left.length) {
    rows.push({ kind: 'remove', text: left[i] ?? '' });
    removed += 1;
    i += 1;
  }
  while (j < right.length) {
    rows.push({ kind: 'add', text: right[j] ?? '' });
    added += 1;
    j += 1;
  }

  return { added, removed, unchanged, identical: false, rows };
}
