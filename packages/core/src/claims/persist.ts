import type { Claim, NormalizedClaims } from './types.js';
import type { BlockProvenanceRecord, ClaimRecord, StorePort } from '../ports/store.js';
import type { ExtractionProvenance, UsageInfo } from '../ports/llm.js';
import { sha256 } from '../markdown/scan.js';

export async function persistNormalizedClaims(options: {
  store: StorePort;
  pageKey: string;
  sourceContent: string;
  claims: NormalizedClaims;
  provenance: ExtractionProvenance;
  usage: UsageInfo;
  generatedAt?: string;
}): Promise<{ claims: number; provenance: BlockProvenanceRecord }> {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const claimRecords: ClaimRecord[] = [];
  for (const claim of options.claims.claims) {
    const evidence = claim.evidence[0];
    if (!evidence) continue;
    claimRecords.push({
      claimKey: claim.claimKey,
      pageKey: options.pageKey,
      blockKey: 'claims',
      text: claim.text,
      sourcePath: evidence.sourcePath,
      startLine: evidence.startLine,
      endLine: evidence.endLine,
      provider: claim.provider,
      sourceHash: claim.sourceHash,
      confidence: claim.confidence,
      createdAt: generatedAt,
      subject: claim.subject,
      predicate: claim.predicate,
      object: claim.object,
    });
  }
  await options.store.upsertClaims(options.pageKey, 'claims', claimRecords);
  const provenance: BlockProvenanceRecord = {
    pageKey: options.pageKey,
    blockKey: 'claims',
    provider: options.provenance.provider,
    model: options.provenance.model,
    promptVersion: options.provenance.promptVersion,
    inputHash: options.provenance.inputHash,
    inputTokens: options.provenance.inputTokens,
    outputTokens: options.provenance.outputTokens,
    estimatedCostUsd: options.provenance.estimatedCostUsd,
    generatedAt,
  };
  await options.store.upsertProvenance(provenance);
  return { claims: claimRecords.length, provenance };
}
