import type { ExtractedEntry } from '../synth/local-deterministic.js';

function escapeLinkTarget(path: string): string {
  return path.replaceAll(']', '\\]').replaceAll('|', '\\|');
}

export function renderSummary(sourcePath: string, count: number): string {
  const safePath = escapeLinkTarget(sourcePath);
  return `来源：\`${safePath}\` · ${count} 条要点\n`;
}

export function renderEntries(sourcePath: string, entries: readonly ExtractedEntry[]): string {
  const safePath = escapeLinkTarget(sourcePath);
  return entries
    .map((entry) => {
      const terminal = /[。！？.!?；;：:]$/.test(entry.text) ? '' : '。';
      return `- ${entry.text}${terminal}（来源：\`${safePath}:${entry.line}\`）\n`;
    })
    .join('');
}

export function renderPageSkeleton(input: { title: string; summary: string; entries: string }): string {
  const title = input.title.replace(/[\r\n]+/g, ' ').trim() || '未命名页面';
  return [
    `# ${title}`,
    '',
    '<!-- wiki:auto:start key=summary -->',
    input.summary,
    '<!-- wiki:auto:end key=summary -->',
    '',
    '<!-- wiki:auto:start key=entries -->',
    input.entries,
    '<!-- wiki:auto:end key=entries -->',
    '',
  ].join('\n');
}
