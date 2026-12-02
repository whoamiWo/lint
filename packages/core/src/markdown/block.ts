import { LintWikiError } from '../errors/codes.js';

export type BlockParseErrorCode =
  | 'MISSING_KEY'
  | 'UNCLOSED'
  | 'DUPLICATE_KEY'
  | 'KEY_MISMATCH'
  | 'NESTED'
  | 'ORPHAN_END';

export interface BlockParseError {
  code: BlockParseErrorCode;
  line: number;
  message: string;
}

export interface BlockSpan {
  key: string;
  /** 1-based，包含 start 标记行。 */
  startLine: number;
  /** 1-based，包含 end 标记行。 */
  endLine: number;
  /** UTF-16 string offset；对应 start 标记行结束符之后。 */
  contentStart: number;
  /** UTF-16 string offset；对应 end 标记行起始处。 */
  contentEnd: number;
}

export interface ParseBlocksResult {
  blocks: BlockSpan[];
  errors: BlockParseError[];
}

interface SourceLine {
  start: number;
  contentEnd: number;
  next: number;
  content: string;
}

interface OpenBlock {
  key: string;
  startLine: number;
  contentStart: number;
}

const START_MARKER = /^\s*<!--\s*wiki:auto:start\b([^>]*)-->\s*$/;
const END_MARKER = /^\s*<!--\s*wiki:auto:end\b([^>]*)-->\s*$/;
/** 4 空格或 tab 开头：可能是缩进代码块（需结合前一行是否为空判断）。 */
const INDENTED_CODE = /^(?: {4}|\t)/;
const KEY_ATTRIBUTE = /(?:^|\s)key\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))/;
const FENCE_OPEN = /^\s*(`{3,}|~{3,})/;

function splitLines(raw: string): SourceLine[] {
  const result: SourceLine[] = [];
  let start = 0;

  while (start < raw.length) {
    let newline = raw.indexOf('\n', start);
    if (newline === -1) newline = raw.length;
    const hasLf = newline < raw.length;
    const contentEnd = hasLf && newline > start && raw[newline - 1] === '\r' ? newline - 1 : newline;
    const next = hasLf ? newline + 1 : newline;

    // Lone CR is also a line ending; preserve it as part of the next offset.
    if (!hasLf) {
      const loneCr = raw.indexOf('\r', start);
      if (loneCr !== -1) {
        result.push({ start, contentEnd: loneCr, next: loneCr + 1, content: raw.slice(start, loneCr) });
        start = loneCr + 1;
        continue;
      }
    }

    result.push({ start, contentEnd, next, content: raw.slice(start, contentEnd) });
    start = next;
  }

  return result;
}

function markerKey(attributes: string): string | undefined {
  const match = KEY_ATTRIBUTE.exec(attributes);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function parseFenceOpen(line: string): { char: '`' | '~'; length: number } | undefined {
  const match = FENCE_OPEN.exec(line);
  if (!match) return undefined;
  const fence = match[1];
  if (!fence) return undefined;
  return { char: fence[0] as '`' | '~', length: fence.length };
}

function closesFence(line: string, fence: { char: '`' | '~'; length: number }): boolean {
  const trimmed = line.trimStart();
  let count = 0;
  while (trimmed[count] === fence.char) count++;
  return count >= fence.length && trimmed.slice(count).trim().length === 0;
}

function addError(
  errors: BlockParseError[],
  code: BlockParseErrorCode,
  line: number,
  message: string,
): void {
  errors.push({ code, line, message });
}

/**
 * 只扫描自动区块标记，不解析后再序列化 Markdown。
 * fenced code 内的伪标记一律忽略；任何结构错误都返回给调用者，写入层必须拒绝。
 */
export function parseBlocks(raw: string): ParseBlocksResult {
  const lines = splitLines(raw);
  const blocks: BlockSpan[] = [];
  const errors: BlockParseError[] = [];
  const seen = new Set<string>();
  let open: OpenBlock | undefined;
  let fence: { char: '`' | '~'; length: number } | undefined;
  // Markdown 的缩进代码块：空行后以 4 空格/tab 开头的行是代码，
  // 里面的伪标记不能当真实区块（否则示例会被覆写，或整页 UNCLOSED）。
  let indentedCode = false;
  let previousBlank = true;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    const lineNumber = index + 1;
    const fenceOpen = parseFenceOpen(line.content);
    const blank = line.content.trim().length === 0;

    if (fence) {
      if (closesFence(line.content, fence)) fence = undefined;
      continue;
    }
    if (fenceOpen) {
      fence = fenceOpen;
      previousBlank = false;
      continue;
    }

    if (indentedCode) {
      if (blank) continue;
      if (INDENTED_CODE.test(line.content)) continue;
      // 非缩进行结束代码块，继续按普通行处理。
      indentedCode = false;
    }
    if (INDENTED_CODE.test(line.content) && !blank && previousBlank) {
      indentedCode = true;
      previousBlank = false;
      continue;
    }
    previousBlank = blank;

    const startMatch = START_MARKER.exec(line.content);
    const endMatch = END_MARKER.exec(line.content);

    if (startMatch) {
      const key = markerKey(startMatch[1] ?? '');
      if (!key) {
        addError(errors, 'MISSING_KEY', lineNumber, '自动区块开始标记缺少 key。');
        continue;
      }
      if (open) {
        addError(errors, 'NESTED', lineNumber, `区块 ${key} 嵌套在 ${open.key} 内；不支持嵌套区块。`);
        continue;
      }
      if (seen.has(key)) {
        addError(errors, 'DUPLICATE_KEY', lineNumber, `页面中出现重复区块 key：${key}。`);
        continue;
      }
      open = { key, startLine: lineNumber, contentStart: line.next };
      continue;
    }

    if (endMatch) {
      const key = markerKey(endMatch[1] ?? '');
      if (!open) {
        addError(errors, 'ORPHAN_END', lineNumber, '自动区块结束标记没有对应的开始标记。');
        continue;
      }
      if (!key) {
        addError(errors, 'MISSING_KEY', lineNumber, '自动区块结束标记缺少 key。');
        open = undefined;
        continue;
      }
      if (key !== open.key) {
        addError(errors, 'KEY_MISMATCH', lineNumber, `结束标记 ${key} 与开始标记 ${open.key} 不匹配。`);
        open = undefined;
        continue;
      }
      blocks.push({
        key,
        startLine: open.startLine,
        endLine: lineNumber,
        contentStart: open.contentStart,
        contentEnd: line.start,
      });
      seen.add(key);
      open = undefined;
    }
  }

  if (open) {
    addError(errors, 'UNCLOSED', open.startLine, `区块 ${open.key} 缺少结束标记。`);
  }

  return { blocks, errors };
}

export interface ReplaceBlockResult {
  output: string;
  changed: boolean;
  span: BlockSpan;
}

/**
 * 只替换自动区块内容。区块外字节完全不触碰；结构有任何错误时拒绝写入。
 */
export function replaceBlockContent(raw: string, key: string, nextContent: string): ReplaceBlockResult {
  const parsed = parseBlocks(raw);
  if (parsed.errors.length > 0) {
    throw new LintWikiError('BLOCK_MALFORMED', {
      details: {
        blockKey: key,
        errors: parsed.errors.map(({ code, line }) => ({ code, line })),
      },
    });
  }

  const span = parsed.blocks.find((candidate) => candidate.key === key);
  if (!span) {
    throw new LintWikiError('BLOCK_MALFORMED', {
      details: { blockKey: key, reason: '区块不存在，拒绝自动创建或重写页面。' },
    });
  }

  const currentContent = raw.slice(span.contentStart, span.contentEnd);
  if (currentContent === nextContent) return { output: raw, changed: false, span };

  const output = raw.slice(0, span.contentStart) + nextContent + raw.slice(span.contentEnd);
  return { output, changed: true, span };
}
