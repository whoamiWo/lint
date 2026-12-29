/** 来源目录里尚未编译进 Wiki 的变化。 */
export interface SourceChanges {
  added: number;
  modified: number;
  deleted: number;
}

/** 轮询间隔：足够及时，又不会在编辑大目录时频繁扫盘。 */
export const SOURCE_WATCH_INTERVAL_MS = 5000;

export function hasPendingSourceChanges(changes: SourceChanges): boolean {
  return changes.added + changes.modified + changes.deleted > 0;
}

export function sameSourceChanges(previous: SourceChanges | null, next: SourceChanges): boolean {
  if (previous === null) return false;
  return previous.added === next.added && previous.modified === next.modified && previous.deleted === next.deleted;
}

/**
 * 把待编译变化写成人话。明确「尚未写入」，因为轮询只负责发现，
 * 预览和应用仍由用户点按钮确认。
 */
export function describePendingChanges(changes: SourceChanges): string {
  const total = changes.added + changes.modified + changes.deleted;
  if (total === 0) return '来源目录没有待编译的变化。';
  const parts: string[] = [];
  if (changes.added > 0) parts.push(`${changes.added} 个新增`);
  if (changes.modified > 0) parts.push(`${changes.modified} 个已修改`);
  if (changes.deleted > 0) parts.push(`${changes.deleted} 个已删除`);
  return `检测到 ${total} 处来源变更（${parts.join('、')}），尚未写入 Wiki。`;
}
