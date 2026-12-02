import { parseFrontmatter } from '../markdown/frontmatter.js';
import { stripInlineMarkdown } from '../markdown/inline.js';

export interface ExtractedEntry {
  text: string;
  /** 条目在来源文件中的 1-based 行号。 */
  line: number;
}

export interface ExtractionResult {
  title: string;
  entries: ExtractedEntry[];
  truncated: boolean;
}

export interface ExtractOptions {
  maxEntries?: number;
  maxEntryLength?: number;
}

const DEFAULT_MAX_ENTRIES = 50;
const DEFAULT_MAX_ENTRY_LENGTH = 400;
const H2 = /^##[ \t]+(.+?)[ \t]*$/;
const LIST_ITEM = /^[ \t]{0,4}[-*][ \t]+(.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

/**
 * 本地确定性合成：把"标题（一级或二级）下的无序列表项"作为条目，附带原始行号。
 * 一级标题是文档标题：只写 `# 标题` 再写要点的笔记是最常见的形态，
 * 若只认二级标题，这类笔记会静默生成空页面。
 * 不调用模型，失败模式可预测，是所有远端 provider 的基线与降级目标。
 */
export function extractEntries(
  input: { relativePath: string; raw: string },
  options: ExtractOptions = {},
): ExtractionResult {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxEntryLength = options.maxEntryLength ?? DEFAULT_MAX_ENTRY_LENGTH;
  // 无 frontmatter 时 parseFrontmatter 返回 body=原文（含 BOM）。
  // 这里统一剥掉 BOM：否则首行 `\uFEFF# 标题` 匹配不到一级标题正则，标题退回文件名。
  const raw = input.raw.startsWith('\uFEFF') ? input.raw.slice(1) : input.raw;
  const frontmatter = parseFrontmatter(raw);
  const lines = raw.split(/\r?\n/);

  const entries: ExtractedEntry[] = [];
  let truncated = false;
  let insideFence = false;
  let fenceChar = '';
  let inSection = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const lineNumber = index + 1;

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1] ?? '';
      if (!insideFence) {
        insideFence = true;
        fenceChar = marker[0] ?? '`';
      } else if (marker[0] === fenceChar) {
        insideFence = false;
      }
      continue;
    }
    if (insideFence) continue;
    // frontmatter 区域整体跳过。
    if (frontmatter.closed && lineNumber < frontmatter.bodyStartLine) continue;

    if (H2.test(line)) {
      inSection = true;
      continue;
    }
    if (/^#[ \t]+/.test(line)) {
      // 文档标题本身也开一个要点区域：标题之后、下一个二级标题之前的列表
      // 视为该文档的要点。标题之前（前言区）的列表仍不抽取。
      inSection = true;
      continue;
    }
    if (!inSection) continue;

    const item = LIST_ITEM.exec(line);
    if (!item) continue;

    const text = stripInlineMarkdown(item[1] ?? '');
    if (text.length === 0 || text.length > maxEntryLength) continue;

    if (entries.length >= maxEntries) {
      truncated = true;
      break;
    }
    entries.push({ text, line: lineNumber });
  }

  const title =
    frontmatter.data.title?.trim() ||
    (lines.find((line) => /^#[ \t]+/.test(line))?.replace(/^#[ \t]+/, '').trim() ?? '') ||
    input.relativePath.replace(/\.md$/i, '');

  return { title, entries, truncated };
}
