import { extractLinks } from '../markdown/links.js';
import { parseBlocks } from '../markdown/block.js';
import { LINT_RULES, type LintRuleId, type LintSeverity } from './rules.js';
import { fingerprintIssue } from './fingerprint.js';

export interface LintIssueDraft {
  ruleId: LintRuleId;
  severity: LintSeverity;
  fingerprint: string;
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
    fingerprint: fingerprintIssue({ ruleId, pageKey: input.pageKey, blockKey, line: input.line, evidence: input.evidence }),
    pageKey: input.pageKey,
    blockKey,
    sourcePath: input.sourcePath ?? null,
    line: Math.max(1, input.line),
    message: rule.message,
    hint: rule.hint,
    evidence: input.evidence,
  };
}

function lineAtOffset(text: string, offset: number): number {
  return 1 + (text.slice(0, offset).match(/\n/g)?.length ?? 0);
}

function isEmptyOutsideGeneratedBlocks(pageText: string, spans: ReturnType<typeof parseBlocks>['blocks']): boolean {
  const chars = pageText.split('');
  const lines = pageText.split(/\r?\n/);
  for (const span of spans) {
    let markerStart = 0;
    for (let line = 1; line < span.startLine; line += 1) markerStart += (lines[line - 1]?.length ?? 0) + 1;
    let markerEnd = markerStart;
    for (let line = span.startLine; line <= span.endLine; line += 1) markerEnd += (lines[line - 1]?.length ?? 0) + 1;
    for (let offset = markerStart; offset < Math.min(markerEnd, chars.length); offset += 1) chars[offset] = '\n';
  }

  const manualEmpty = chars
    .join('')
    .split(/\r?\n/)
    .every((line) => line.trim() === '' || /^\s*#/.test(line));
  if (!manualEmpty) return false;

  // 人工区为空时，还需确认自动区块本身也没有实质内容。
  return spans.every((span) => pageText.slice(span.contentStart, span.contentEnd).trim() === '');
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
      evidence: `${error.code}:${error.message}`,
    }));
  }

  for (const link of extractLinks(input.pageText)) {
    if (link.kind !== 'wiki' && link.kind !== 'link') continue;
    if (input.knownPageKeys.has(link.target)) continue;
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

    const rows = content.split(/\r?\n/);
    let offset = block.contentStart;
    for (const row of rows) {
      if (/^\s*[-*]\s+/.test(row) && !/来源：`[^`]+:\d+`/.test(row)) {
        issues.push(makeIssue('SOURCE_MISSING', {
          pageKey: input.pageKey,
          blockKey: block.key,
          sourcePath: input.sourcePath,
          line: lineAtOffset(input.pageText, offset),
          evidence: row.trim(),
        }));
      }
      offset += row.length + (input.pageText.includes('\r\n') ? 2 : 1);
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
