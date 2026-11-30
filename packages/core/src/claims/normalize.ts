import { createHash } from 'node:crypto';
import { RawClaimSchema } from './schema.js';
import type { Claim, ClaimDrop, NormalizedClaims } from './types.js';
import type { ExtractionProvenance, RawClaim } from '../ports/llm.js';

function validRelativePath(path: string): boolean {
  return path.length > 0 && !path.startsWith('/') && !path.startsWith('\\') && !/^[A-Za-z]:/.test(path) && !path.split(/[\\/]/).includes('..');
}

function quoteExists(content: string, quote: string, startLine: number, endLine: number): boolean {
  const lines = content.split(/\r?\n/);
  if (startLine < 1 || endLine < startLine || endLine > lines.length) return false;
  return lines.slice(startLine - 1, endLine).join('\n').includes(quote) || content.includes(quote);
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
    const claimKey = createHash('sha256')
      .update(`${value.subject}\0${value.predicate}\0${value.object}\0${evidence.sourcePath}:${evidence.startLine}-${evidence.endLine}`)
      .digest('hex');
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
