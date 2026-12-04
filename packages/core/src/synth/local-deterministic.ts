import { parseFrontmatter } from '../markdown/frontmatter.js';
import { splitLines } from '../markdown/lines.js';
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
const H1 = /^ {0,3}#[ \t]+/;
const H2 = /^ {0,3}##[ \t]+(.+?)[ \t]*$/;
// 无序列表（- * +）与有序列表（1. / 2)）都算要点：中文笔记大量用有序列表，
// 只认 -/* 会让整篇笔记静默生成空页面。
const LIST_ITEM = /^[ \t]{0,4}(?:[-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
/** setext 标题下划线（=== 或 ---），CommonMark 允许的标题写法。 */
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
/** 4 空格或 tab 开头：可能是缩进代码块（需结合前一行是否为空）。 */
const INDENTED_CODE = /^(?: {4}|\t)/;
/** 引用块：引用里的列表是引文不是来源要点。 */
const QUOTE = /^ {0,3}>/;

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
  // 共用全仓库唯一的行切分器：CRLF / 孤立 CR / LF 都算行结束符，
  // 否则同一份文件在抽取与区块解析里被切成不同的行，行号契约失效。
  const lines = splitLines(raw);

  const entries: ExtractedEntry[] = [];
  let truncated = false;
  let insideFence = false;
  let fenceChar = '';
  let fenceLength = 0;
  let inSection = false;
  let indentedCode = false;
  let previousBlank = true;
  let setextTitle: string | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const lineNumber = index + 1;

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1] ?? '';
      if (!insideFence) {
        insideFence = true;
        fenceChar = marker[0] ?? '`';
        fenceLength = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLength && /^\s*`+\s*$|^\s*~+\s*$/.test(line)) {
        // CommonMark：关闭围栏至少与开启等长，且关闭行不能带 info string。
        // 四反引号里的三反引号示例不是关闭，否则示例条目会被写进 Wiki。
        insideFence = false;
        fenceLength = 0;
      }
      continue;
    }
    if (insideFence) continue;

    // 缩进代码块：空行之后以 4 空格/tab 开始的行属于代码，里面的「- xxx」不是要点。
    // 与 markdown/block.ts 的判定保持一致，避免两套实现再次漂移。
    if (line.trim() === '') {
      previousBlank = true;
      if (!inSection) continue;
      continue;
    }
    // 缩进列表项（嵌套列表）优先判为列表，而不是缩进代码块：
    // 中文笔记里「## 要点」下直接写缩进子列表非常常见；真正的代码请用围栏，
    // 这也是文档里推荐的写法。只有非列表的缩进行才进入代码块状态。
    if (indentedCode) {
      // 代码块内的一切缩进行（包括形如列表的行）都是代码。
      if (INDENTED_CODE.test(line)) continue;
      indentedCode = false;
    } else if (previousBlank && INDENTED_CODE.test(line) && !LIST_ITEM.test(line)) {
      indentedCode = true;
      previousBlank = false;
      continue;
    }
    previousBlank = false;

    // frontmatter 区域整体跳过。
    if (frontmatter.closed && lineNumber < frontmatter.bodyStartLine) continue;

    // setext：下一行是 === / --- 时，当前行是标题（而不是正文或列表）。
    // 上一行本身是列表项时不算：`-   ` 既是空列表项也是合法的 setext 下划线，
    // 在 LintWiki 里优先当列表（否则缩进子列表会被无理吞掉）。
    const previousLine = index > 0 ? (lines[index - 1] ?? '') : '';
    const previousIsListItem = LIST_ITEM.test(previousLine) || QUOTE.test(previousLine);
    if (SETEXT_UNDERLINE.test(line) && previousLine.trim() !== '' && !previousIsListItem) {
      if (setextTitle === undefined) setextTitle = previousLine.trim();
      inSection = true;
      continue;
    }
    // 标题的下一行若是 setext 下划线，则本行按标题处理（列表项除外）。
    if (SETEXT_UNDERLINE.test(lines[index + 1] ?? '') && line.trim() !== '' && !LIST_ITEM.test(line)) continue;

    if (H2.test(line)) {
      inSection = true;
      continue;
    }
    if (H1.test(line)) {
      // 文档标题本身也开一个要点区域：标题之后、下一个二级标题之前的列表
      // 视为该文档的要点。标题之前（前言区）的列表仍不抽取。
      inSection = true;
      continue;
    }
    if (!inSection) continue;
    if (QUOTE.test(line)) continue;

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
    (lines.find((line) => H1.test(line))?.replace(H1, '').trim() ?? '') ||
    setextTitle ||
    input.relativePath.replace(/\.md$/i, '');

  return { title, entries, truncated };
}
