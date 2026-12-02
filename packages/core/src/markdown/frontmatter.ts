/**
 * 轻量 frontmatter 解析：只处理顶层 `key: value`，不引入 YAML 库。
 * 理由：S1 只需要读取少数映射键；边界明确比通用性更重要。
 */

import { splitLinesWithOffsets } from './lines.js';

export interface FrontmatterResult {
  data: Record<string, string>;
  /** frontmatter 之后的正文（无 frontmatter 时为原文）。 */
  body: string;
  /** 正文首行在原文中的 1-based 行号。 */
  bodyStartLine: number;
  closed: boolean;
}

const DELIMITER = /^---[ \t]*$/;
const KEY_VALUE = /^([A-Za-z0-9_.-]+)[ \t]*:[ \t]*(.*)$/;

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function normalizeValue(raw: string): string {
  const unquoted = unquote(raw);
  const flowSequence = /^\[(.*)\]$/.exec(unquoted);
  if (flowSequence) {
    return (flowSequence[1] ?? '')
      .split(',')
      .map((item) => unquote(item))
      .filter((item) => item.length > 0)
      .join(',');
  }
  return unquoted;
}

export function parseFrontmatter(raw: string): FrontmatterResult {
  // 先剥 BOM 再判断：Windows 记事本等保存的文件以 BOM 开头，
  // 若不先剥离，`startsWith('---')` 会失败，整段元数据被当成正文丢弃。
  const frontmatterInput = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  const empty: FrontmatterResult = { data: {}, body: raw, bodyStartLine: 1, closed: false };
  if (!frontmatterInput.startsWith('---')) return empty;

  const lines = splitLinesWithOffsets(frontmatterInput);
  if (lines.length < 2 || !DELIMITER.test(lines[0]?.content ?? '')) return empty;

  const data: Record<string, string> = {};
  let index = 1;
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) break;
    if (DELIMITER.test(line.content)) {
      // 正文按偏移切，不重新 join：重新拼接会把孤立 CR 改成 LF、
      // 也会把混合换行风格悄悄归一，导致后续行号与磁盘内容对不上。
      const body = frontmatterInput.slice(line.next);
      return { data, body, bodyStartLine: index + 2, closed: true };
    }
    if (line.content.trim() === '' || line.content.trimStart().startsWith('#')) continue;
    const match = KEY_VALUE.exec(line.content);
    if (!match) continue;
    const key = match[1];
    if (!key) continue;
    data[key] = normalizeValue(match[2] ?? '');
  }

  // 未闭合：不把正文误当元数据。
  return empty;
}
