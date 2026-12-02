import type { ExtractedEntry } from '../synth/local-deterministic.js';
import { encodeCodeSpan } from '../markdown/source-ref.js';

function escapeLinkTarget(path: string): string {
  return path.replaceAll(']', '\\]').replaceAll('|', '\\|');
}

export function renderSummary(sourcePath: string, count: number): string {
  return `来源：${encodeCodeSpan(escapeLinkTarget(sourcePath))} · ${count} 条要点\n`;
}

export function renderEntries(sourcePath: string, entries: readonly ExtractedEntry[]): string {
  const safePath = escapeLinkTarget(sourcePath);
  // 不额外补句号：页面文本必须与来源条目逐字一致，
  // 否则索引重建时从页面反推的 claimKey 会与写入时的不一致，裁决记录无法对应。
  // 路径里的反引号用可变长 code span 保护（见 markdown/source-ref.ts）。
  return entries
    .map((entry) => `- ${entry.text}（来源：${encodeCodeSpan(`${safePath}:${entry.line}`)}）\n`)
    .join('');
}

export function renderPageSkeleton(input: { title: string; summary: string; entries: string }): string {
  const title = input.title.replace(/[\r\n]+/g, ' ').trim() || '未命名页面';
  // 与 updateAutoBlocks 的拼接方式保持逐字节一致：区块内容原样嵌在
  // start/end 行之间，不能再由 join 额外塞一个换行。否则 create 落盘后
  // 磁盘区块内容 ≠ 计划 nextHash，下一次预览会把没变的区块判成 write。
  return (
    `# ${title}\n\n` +
    `<!-- wiki:auto:start key=summary -->\n${input.summary}<!-- wiki:auto:end key=summary -->\n\n` +
    `<!-- wiki:auto:start key=entries -->\n${input.entries}<!-- wiki:auto:end key=entries -->\n\n`
  );
}
