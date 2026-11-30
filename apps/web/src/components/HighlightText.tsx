import { Fragment } from 'react';

/**
 * 把 needle 在 text 中的所有出现切成分段，保证只做文本拼接、不做 HTML 注入。
 * 用 indexOf 而非正则：用户输入里的 . * + ? 等字符不会变成模式。
 */
export function splitHighlight(text: string, needles: readonly string[]): Array<{ text: string; hit: boolean }> {
  const terms = needles.map((term) => term.trim()).filter((term) => term.length > 0);
  if (terms.length === 0 || text.length === 0) return [{ text, hit: false }];

  const lower = text.toLowerCase();
  const ranges: Array<{ start: number; end: number }> = [];
  for (const term of terms) {
    const needle = term.toLowerCase();
    let from = 0;
    while (from < lower.length) {
      const index = lower.indexOf(needle, from);
      if (index < 0) break;
      ranges.push({ start: index, end: index + needle.length });
      from = index + needle.length;
    }
  }
  if (ranges.length === 0) return [{ text, hit: false }];

  // 合并重叠区间，避免同一个字符被切两次产生错位片段。
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
      continue;
    }
    merged.push({ ...range });
  }

  const parts: Array<{ text: string; hit: boolean }> = [];
  let cursor = 0;
  for (const range of merged) {
    if (range.start > cursor) parts.push({ text: text.slice(cursor, range.start), hit: false });
    parts.push({ text: text.slice(range.start, range.end), hit: true });
    cursor = range.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return parts;
}

export function HighlightText({
  text,
  needles,
}: {
  text: string;
  needles: readonly string[];
}) {
  const parts = splitHighlight(text, needles);
  return (
    <>
      {parts.map((part, index) =>
        part.hit ? (
          <mark key={index} className="rounded bg-yellow-200 px-0.5 text-slate-900">
            {part.text}
          </mark>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
