export interface ScanSummary {
  scanned: number;
  added?: number;
  modified?: number;
  deleted?: number;
}

/** 把「检查来源」结果写成一句人话：有变化时直接告诉用户去预览编译。 */
export function describeScanResult(result: ScanSummary): string {
  const added = result.added ?? 0;
  const modified = result.modified ?? 0;
  const deleted = result.deleted ?? 0;
  const pending = added + modified;
  if (pending === 0 && deleted === 0) {
    return `已检查 ${result.scanned} 个来源文件，没有发现待编译的变化。`;
  }
  const parts: string[] = [];
  if (added > 0) parts.push(`${added} 个新增`);
  if (modified > 0) parts.push(`${modified} 个已修改`);
  if (deleted > 0) parts.push(`${deleted} 个已删除`);
  return `发现来源有更新（${parts.join('、')}）。点击「预览变更」确认后再应用。`;
}
