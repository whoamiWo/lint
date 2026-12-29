/** 区块键到界面人话标签的映射；内部 key 只放在 title 悬停提示里。 */
const BLOCK_LABELS: Record<string, string> = {
  summary: '摘要',
  entries: '条目',
};

export function blockKeyLabel(blockKey: string): string {
  return BLOCK_LABELS[blockKey] ?? blockKey;
}

/** 问题位置的人话展示，例如 `cache · 条目 第 12 行`；原始 key 由组件放进 title。 */
export function issueLocationText(pageKey: string, blockKey: string | null, line: number): string {
  return blockKey ? `${pageKey} · ${blockKeyLabel(blockKey)} 第 ${line} 行` : `${pageKey} 第 ${line} 行`;
}

/** 悬停提示里保留原始内部 key，方便排查，但不占正文视觉。 */
export function issueLocationTitle(pageKey: string, blockKey: string | null, line: number): string {
  return blockKey ? `${pageKey} · ${blockKey}:${line}` : `${pageKey}:${line}`;
}
