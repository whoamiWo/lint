import { createHash } from 'node:crypto';
import { normalizeForComparison } from '../markdown/inline.js';
import { RawClaimSchema } from './schema.js';
import type { Claim, ClaimDrop, NormalizedClaims } from './types.js';
import type { ExtractionProvenance, RawClaim } from '../ports/llm.js';
import { splitLines } from '../markdown/lines.js';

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
  // 空串是任意字符串的子串；空白引用没有提供可核验的证据。
  if (normalizeForComparison(quote).length === 0) return false;
  const lines = splitLines(content);
  if (startLine < 1 || endLine < startLine || endLine > lines.length) return false;
  const excerpt = lines.slice(startLine - 1, endLine).join('\n');
  if (excerpt.includes(quote)) return true;
  return normalizeForComparison(excerpt).includes(normalizeForComparison(quote));
}

/**
 * 候选结论的身份键：同一（主谓宾 + 来源文件）只对应一条记录。
 * 行号漂移不改变结论本身——把行号编进键会让移动过的结论复活为「新」候选，
 * 用户已做的驳回/接受会跟着失效，同一来源的记录也会不断叠加。
 */
function evidenceKey(claim: { subject: string; predicate: string; object: string }, evidence: { sourcePath: string; startLine: number; endLine: number }): string {
  return createHash('sha256')
    .update(`${claim.subject}\0${claim.predicate}\0${claim.object}\0${evidence.sourcePath}`)
    .digest('hex');
}

/**
 * 升级前的旧公式（含行号）。历史裁决事件已经按旧键落盘，
 * 读取端（isClaimRejected）用它做迁移匹配，写入端不再使用。
 */
export function legacyEvidenceKey(
  claim: { subject: string; predicate: string; object: string },
  evidence: { sourcePath: string; startLine: number; endLine: number },
): string {
  return createHash('sha256')
    .update(`${claim.subject}\0${claim.predicate}\0${claim.object}\0${evidence.sourcePath}:${evidence.startLine}-${evidence.endLine}`)
    .digest('hex');
}

/**
 * 按新键或旧键给出这条结论可能被裁决过的全部键（新键优先）。
 * 索引里的 ClaimRecord 不带 evidence 数组（只有 sourcePath/startLine/endLine），
 * 所以这里同时接受两种形态，避免调用方为了算旧键再拼一个假数组。
 */
export function claimKeyCandidates(claim: {
  claimKey: string;
  subject: string;
  predicate: string;
  object: string;
  evidence?: readonly { sourcePath: string; startLine: number; endLine: number }[];
  sourcePath?: string;
  startLine?: number;
  endLine?: number;
}): string[] {
  const keys = [claim.claimKey];
  const evidenceList = claim.evidence ?? (
    claim.sourcePath !== undefined && claim.startLine !== undefined && claim.endLine !== undefined
      ? [{ sourcePath: claim.sourcePath, startLine: claim.startLine, endLine: claim.endLine }]
      : []
  );
  for (const evidence of evidenceList) {
    const legacy = legacyEvidenceKey(claim, evidence);
    if (!keys.includes(legacy)) keys.push(legacy);
  }
  return keys;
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
    if (!evidence || value.evidence.some((item) => !validRelativePath(item.sourcePath))) {
      dropped.push({ reason: 'INVALID_PATH', claim: candidate });
      continue;
    }
    const lineCount = splitLines(input.sourceContent).length;
    if (value.evidence.some((item) => item.sourcePath === input.sourcePath &&
      (item.startLine < 1 || item.endLine < item.startLine || item.endLine > lineCount))) {
      dropped.push({ reason: 'INVALID_LINE', claim: candidate });
      continue;
    }
    if (value.evidence.some((item) => item.sourcePath === input.sourcePath &&
      !quoteExists(input.sourceContent, item.quote, item.startLine, item.endLine))) {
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
