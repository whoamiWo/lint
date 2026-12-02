import { createHash } from 'node:crypto';
import { normalizeForComparison } from '../markdown/inline.js';
import { RawClaimSchema } from './schema.js';
import type { Claim, ClaimDrop, NormalizedClaims } from './types.js';
import type { ExtractionProvenance, RawClaim } from '../ports/llm.js';

function validRelativePath(path: string): boolean {
  return path.length > 0 && !path.startsWith('/') && !path.startsWith('\\') && !/^[A-Za-z]:/.test(path) && !path.split(/[\\/]/).includes('..');
}

/**
 * 引用必须落在模型标注的行号区间内，整文件出现不算数：
 * 否则模型写错行号也能入库，证据不可核对。
 *
 * 两端都先去掉行内标记并折叠空白：本地抽取会去掉 ** 等装饰，
 * 模型也常把跨行引用写成一行。比较的是「读起来的文字」，不是原始字节。
 */
function quoteExists(content: string, quote: string, startLine: number, endLine: number): boolean {
  const lines = content.split(/\r?\n/);
  if (startLine < 1 || endLine < startLine || endLine > lines.length) return false;
  const excerpt = lines.slice(startLine - 1, endLine).join('\n');
  if (excerpt.includes(quote)) return true;
  return normalizeForComparison(excerpt).includes(normalizeForComparison(quote));
}

function evidenceKey(claim: { subject: string; predicate: string; object: string }, evidence: { sourcePath: string; startLine: number; endLine: number }): string {
  return createHash('sha256')
    .update(`${claim.subject}\0${claim.predicate}\0${claim.object}\0${evidence.sourcePath}:${evidence.startLine}-${evidence.endLine}`)
    .digest('hex');
}

/**
 * 选定与 claimKey 绑定的主证据（持久化时要用同一选择，
 * 否则落库行号/路径和 key 依据的不是同一条）。
 */
export function primaryEvidence<T extends { sourcePath: string; startLine: number; endLine: number }>(
  claim: { claimKey: string; subject: string; predicate: string; object: string; evidence: T[] },
): T | undefined {
  return claim.evidence.find((item) => evidenceKey(claim, item) === claim.claimKey) ?? claim.evidence[0];
}

export function normalizeClaims(input: {
  claims: unknown[];
  sourcePath: string;
  sourceContent: string;
  provenance: ExtractionProvenance;
}): NormalizedClaims {
  const claims: Claim[] = [];
  const dropped: ClaimDrop[] = [];
  for (const candidate of input.claims) {
    const parsed = RawClaimSchema.safeParse(candidate);
    if (!parsed.success) {
      dropped.push({ reason: 'INVALID_SCHEMA', claim: candidate });
      continue;
    }
    const value = parsed.data;
    if (value.evidence.length === 0) {
      dropped.push({ reason: 'INVALID_SCHEMA', claim: candidate });
      continue;
    }
    const evidence = value.evidence.find((item) => item.sourcePath === input.sourcePath);
    if (!evidence) {
      dropped.push({ reason: 'INVALID_PATH', claim: candidate });
      continue;
    }
    if (!validRelativePath(evidence.sourcePath)) {
      dropped.push({ reason: 'INVALID_PATH', claim: candidate });
      continue;
    }
    const lineCount = input.sourceContent.split(/\r?\n/).length;
    if (evidence.startLine < 1 || evidence.endLine < evidence.startLine || evidence.endLine > lineCount) {
      dropped.push({ reason: 'INVALID_LINE', claim: candidate });
      continue;
    }
    if (!quoteExists(input.sourceContent, evidence.quote, evidence.startLine, evidence.endLine)) {
      dropped.push({ reason: 'QUOTE_NOT_FOUND', claim: candidate });
      continue;
    }
    const claimKey = evidenceKey(value, evidence);
    claims.push({
      claimKey,
      subject: value.subject,
      predicate: value.predicate,
      object: value.object,
      text: value.text,
      evidence: value.evidence,
      confidence: value.confidence ?? null,
      provider: input.provenance.provider,
      sourceHash: input.provenance.sourceHash,
    });
  }
  return { claims, dropped };
}
