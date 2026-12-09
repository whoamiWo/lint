/**
 * 来源标注的统一编码/解析。
 *
 * 渲染（page/render.ts、adjudication/claims.ts）把 `来源：path:line` 写进页面，
 * 索引重建（recovery/repair-index.ts）与断链规则（lint/engine.ts）再从页面读回来。
 * 两侧必须共用这一对函数：各写一套就会让路径里的特殊字符把 claimKey 算成不同值。
 *
 * 规则：内容含反引号时用「比内容最长反引号串多一个」的反引号包裹（CommonMark code span），
 * 并在两端各补一个空格，避免首尾反引号被当成定界符的一部分。
 */

/** 反引号串的最长长度（没有反引号则为 0）。 */
function longestBacktickRun(text: string): number {
  let longest = 0;
  let current = 0;
  for (const char of text) {
    if (char === '`') {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

/** 把任意来源路径编码成可安全放进 Markdown code span 的字符串。 */
export function encodeCodeSpan(text: string): string {
  const fence = '`'.repeat(longestBacktickRun(text) + 1);
  const padding = text.includes('`') ? ' ' : '';
  return `${fence}${padding}${text}${padding}${fence}`;
}

/**
 * 从页面行里解析来源标注。
 * 接受 `- 文本（来源：\`path:line\`）` 以及可选的 `· 已接受` 后缀。
 * 路径里的 `]` / `|` 按渲染侧转义还原。
 */
export function parseSourceAnnotation(row: string): {
  text: string;
  sourcePath: string;
  line: number;
  accepted: boolean;
} | undefined {
  // code span 用反向引用匹配成对的反引号，内容可以是任意字符（包括反引号）。
  const match = /^\s*[-*+]\s+([\s\S]+?)（来源：(`+)([\s\S]*?)\2(?: · 已接受)?(?: · 来源已移除)?）\s*$/.exec(row);
  if (!match) return undefined;
  const raw = match[3] ?? '';
  const trimmed = raw.startsWith(' ') && raw.endsWith(' ') ? raw.slice(1, -1) : raw;
  const location = /:([0-9]+)$/.exec(trimmed);
  if (!location) return undefined;
  const path = trimmed.slice(0, -location[0].length).replaceAll('\\]', ']').replaceAll('\\|', '|');
  const text = match[1];
  if (!text) return undefined;
  return {
    text,
    sourcePath: path,
    line: Number(location[1]),
    accepted: / · 已接受/.test(row),
  };
}
