import type { Claim, NormalizedClaims } from './types.js';
import { primaryEvidence } from './normalize.js';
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
    // claimKey 绑定的可能是证据数组中的任一条（见 normalize.ts），
    // 落库必须选同一条，否则行号/路径与 key 对不上。
    const evidence = primaryEvidence(claim);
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
