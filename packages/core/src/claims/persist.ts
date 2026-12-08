import type { Claim, NormalizedClaims } from './types.js';
import { primaryEvidence } from './normalize.js';
import type { BlockProvenanceRecord, ClaimRecord, StorePort } from '../ports/store.js';
import type { ExtractionProvenance, UsageInfo } from '../ports/llm.js';
import { sha256 } from '../markdown/scan.js';
import { LintWikiError } from '../errors/codes.js';

export async function persistNormalizedClaims(options: {
  store: StorePort;
  pageKey: string;
  /** 本次抽取的来源文件（claims 相对路径）；收敛与主证据选择都以它为准。
   * 缺省时按本批结论的主证据推断（兼容旧调用点）。 */
  sourcePath?: string;
  sourceContent: string;
  claims: NormalizedClaims;
  provenance: ExtractionProvenance;
  usage: UsageInfo;
  generatedAt?: string;
}): Promise<{ claims: number; provenance: BlockProvenanceRecord }> {
  return options.store.transaction?.(() => persistClaimsWithinTransaction(options)) ?? persistClaimsWithinTransaction(options);
}

async function persistClaimsWithinTransaction(options: {
  store: StorePort;
  pageKey: string;
  sourcePath?: string;
  sourceContent: string;
  claims: NormalizedClaims;
  provenance: ExtractionProvenance;
  usage: UsageInfo;
  generatedAt?: string;
}): Promise<{ claims: number; provenance: BlockProvenanceRecord }> {
  if (options.claims.claims.length === 0 && options.claims.dropped.length > 0) {
    throw new LintWikiError('MODEL_UNAVAILABLE', {
      detailMessage: '本次抽取没有通过证据校验，已保留原有结论；请重试或检查模型输出。',
      details: { dropped: options.claims.dropped.map((drop) => drop.reason) },
    });
  }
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
  // 同一来源的结论要以「本次抽取」为准收敛：行号漂移不改变结论身份（claimKey 不含行号），
  // 但真正的新增/删除必须同步反映——旧的追加语义会让同一来源的记录无限叠加，
  // 已驳回的结论也会跟着复活。
  const sourcePath = options.sourcePath ?? (options.claims.claims.length > 0 ? primaryEvidence(options.claims.claims[0]!)?.sourcePath : undefined);
  if (sourcePath !== undefined) {
    if (options.store.replaceClaimsForSource) {
      await options.store.replaceClaimsForSource(options.pageKey, 'claims', sourcePath, claimRecords);
    } else {
      await options.store.deleteClaimsBySource?.(options.pageKey, 'claims', sourcePath);
      await options.store.upsertClaims(options.pageKey, 'claims', claimRecords);
    }
  } else {
    await options.store.upsertClaims(options.pageKey, 'claims', claimRecords);
  }
  const provenance: BlockProvenanceRecord = {
    pageKey: options.pageKey,
    blockKey: 'claims',
    sourcePath: sourcePath ?? '',
    provider: options.provenance.provider,
    model: options.provenance.model,
    fallbackFrom: options.provenance.fallbackFrom,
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
