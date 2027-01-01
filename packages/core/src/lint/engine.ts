import { extractLinks } from '../markdown/links.js';
import { parseBlocks } from '../markdown/block.js';
import { splitLines } from '../markdown/lines.js';
import { parseSourceAnnotation } from '../markdown/source-ref.js';
import { LINT_RULES, type LintRuleId, type LintSeverity } from './rules.js';
import { fingerprintIssue, legacyFingerprintIssue } from './fingerprint.js';

export interface LintIssueDraft {
  ruleId: LintRuleId;
  severity: LintSeverity;
  fingerprint: string;
  /** 旧版（含行号）指纹，仅用于把升级前落库的裁决迁移到新指纹。 */
  legacyFingerprint: string;
  pageKey: string;
  blockKey: string | null;
  sourcePath: string | null;
  line: number;
  message: string;
  hint: string;
  evidence: string;
}

export interface LintPageInput {
  pageKey: string;
  pageText: string;
  knownPageKeys: ReadonlySet<string>;
  baselineBlockKeys?: ReadonlySet<string>;
  sourcePath?: string;
}

export function makeIssue(
  ruleId: LintRuleId,
  input: { pageKey: string; blockKey?: string | null; sourcePath?: string | null; line: number; evidence: string },
): LintIssueDraft {
  const rule = LINT_RULES[ruleId];
  const blockKey = input.blockKey ?? null;
  return {
    ruleId,
    severity: rule.severity,
    fingerprint: fingerprintIssue({ ruleId, pageKey: input.pageKey, blockKey, evidence: input.evidence }),
    legacyFingerprint: legacyFingerprintIssue({ ruleId, pageKey: input.pageKey, blockKey, line: input.line, evidence: input.evidence }),
    pageKey: input.pageKey,
    blockKey,
    sourcePath: input.sourcePath ?? null,
    line: Math.max(1, input.line),
    message: rule.message,
    hint: rule.hint,
    evidence: input.evidence,
  };
}

/** 预建换行偏移表并二分查找，避免 entries 逐行 slice+正则导致 O(L^2)。 */
function makeLineLocator(text: string): (offset: number) => number {
  const breaks: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) breaks.push(i);
  }
  return (offset: number) => {
    let low = 0;
    let high = breaks.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if ((breaks[mid] as number) < offset) low = mid + 1;
      else high = mid;
    }
    return low + 1;
  };
}

function isEmptyOutsideGeneratedBlocks(pageText: string, spans: ReturnType<typeof parseBlocks>['blocks']): boolean {
  // 按行号剔除自动区块（含标记行），而不是手工累加字符偏移：
  // 后者对 CRLF/混合行尾会算错，导致空页判断漂移。
  const lines = splitLines(pageText);
  const generated = new Set<number>();
  for (const span of spans) {
    for (let line = span.startLine; line <= span.endLine; line += 1) generated.add(line);
  }

  const manualEmpty = lines
    .filter((_line, index) => !generated.has(index + 1))
    .every((line) => line.trim() === '' || /^\s*#/.test(line));
  if (!manualEmpty) return false;

  // 人工区为空时，还需确认自动区块本身也没有实质内容。
  return spans.every((span) => pageText.slice(span.contentStart, span.contentEnd).trim() === '');
}

/** 把相对目标合并到基础目录，'..' 越出根目录则视为解析失败。 */
function joinPosix(base: string, target: string): string {
  const parts = [...(base ? base.split('/') : []), ...target.split('/')];
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return '';
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join('/');
}

/**
 * 链接是否解析到某个已知页面。依次尝试：
 * 1) wiki 根目录相对（显式写全路径）；
 * 2) 所在页面目录相对（Markdown 相对链接语义）；
 * 3) 无路径段的 Obsidian 短链接（按页面名匹配）。
 */
function linkResolves(target: string, pageKey: string, known: ReadonlySet<string>, kind: 'wiki' | 'link', rootRelative = false): boolean {
  if (target.length === 0) return false;
  if (rootRelative) return known.has(target.replace(/^\/+/, ''));
  if (kind === 'wiki') {
    if (known.has(target)) return true;
    if (target.startsWith('.')) {
      const baseDir = pageKey.includes('/') ? pageKey.slice(0, pageKey.lastIndexOf('/')) : '';
      return known.has(joinPosix(baseDir, target));
    }
    if (!target.includes('/')) {
      for (const key of known) {
        if (key.split('/').pop() === target) return true;
      }
    }
    return false;
  }
  const baseDir = pageKey.includes('/') ? pageKey.slice(0, pageKey.lastIndexOf('/')) : '';
  return known.has(joinPosix(baseDir, target));
}

/** 确定性 L0 子集：坏区块、断链、无来源条目、缺 baseline、空页。 */
export function runLintOnPage(input: LintPageInput): LintIssueDraft[] {
  const issues: LintIssueDraft[] = [];
  const parsed = parseBlocks(input.pageText);

  for (const error of parsed.errors) {
    issues.push(makeIssue('AUTO_BLOCK_MALFORMED', {
      pageKey: input.pageKey,
      sourcePath: input.sourcePath,
      line: error.line,
      // 不再把内部错误码（UNCLOSED 等）写进 evidence：
      // evidence 会直接展示给用户，错误码对他们没有意义。
      evidence: error.message,
    }));
  }

  for (const link of extractLinks(input.pageText)) {
    if (link.kind !== 'wiki' && link.kind !== 'link') continue;
    if (linkResolves(link.target, input.pageKey, input.knownPageKeys, link.kind, link.rootRelative)) continue;
    issues.push(makeIssue('LINK_BROKEN', {
      pageKey: input.pageKey,
      sourcePath: input.sourcePath,
      line: link.line,
      evidence: link.target,
    }));
  }

  for (const block of parsed.blocks) {
    const content = input.pageText.slice(block.contentStart, block.contentEnd);
    if (input.baselineBlockKeys && !input.baselineBlockKeys.has(block.key)) {
      issues.push(makeIssue('BLOCK_BASELINE_MISSING', {
        pageKey: input.pageKey,
        blockKey: block.key,
        sourcePath: input.sourcePath,
        line: block.startLine,
        evidence: `区块 ${block.key} 没有已知基线`,
      }));
    }
    if (block.key !== 'entries') continue;

    const rows = splitLines(content);
    const locateLine = makeLineLocator(input.pageText);
    let offset = block.contentStart;
    for (const row of rows) {
      if (/^\s*[-*+]\s+/.test(row) && !parseSourceAnnotation(row)) {
        issues.push(makeIssue('SOURCE_MISSING', {
          pageKey: input.pageKey,
          blockKey: block.key,
          sourcePath: input.sourcePath,
          line: locateLine(offset),
          evidence: row.trim(),
        }));
      }
      offset += row.length;
      // 逐个行尾推进，不假设整页统一 LF/CRLF。
      if (input.pageText.startsWith('\r\n', offset)) offset += 2;
      else if (input.pageText.startsWith('\n', offset)) offset += 1;
      else if (input.pageText.startsWith('\r', offset)) offset += 1;
    }
  }

  if (isEmptyOutsideGeneratedBlocks(input.pageText, parsed.blocks)) {
    issues.push(makeIssue('EMPTY_PAGE', {
      pageKey: input.pageKey,
      sourcePath: input.sourcePath,
      line: 1,
      evidence: input.pageKey,
    }));
  }

  return issues;
}
