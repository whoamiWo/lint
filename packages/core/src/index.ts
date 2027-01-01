export { APP_VERSION } from './version.js';
export type { LintWikiConfig, ProviderName } from './config/schema.js';
export { configSchema, DEFAULT_CONFIG, parseConfig } from './config/schema.js';
export { parseConfigText } from './config/load.js';
export {
  ERROR_CODES,
  ERROR_EXIT_CODE,
  ERROR_HINTS,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  LintWikiError,
  isErrorCode,
  toPublicError,
} from './errors/codes.js';
export type { ErrorCode, PublicError } from './errors/codes.js';
export { parseBlocks, replaceBlockContent } from './markdown/block.js';
export type { BlockParseError, BlockParseErrorCode, BlockSpan, ParseBlocksResult, ReplaceBlockResult } from './markdown/block.js';
export { parseFrontmatter } from './markdown/frontmatter.js';
export { isRealPathWithin, isWithinPath } from './fs/path-guard.js';
export { extractLinks, normalizeLinkTarget } from './markdown/links.js';
export type { ExtractedLink, ExtractedLinkKind } from './markdown/links.js';
export type { FrontmatterResult } from './markdown/frontmatter.js';
export { isIgnored, scanMarkdown, sha256 } from './markdown/scan.js';
export type { ScanOptions, ScannedFile } from './markdown/scan.js';
export { isValidPageKey, resolvePageKey, slugSegment } from './mapping/page-key.js';
export type { MappingFailure, MappingResult } from './mapping/page-key.js';
export { renderEntries, renderPageSkeleton, renderSummary } from './page/render.js';
export { extractEntries } from './synth/local-deterministic.js';
export type { ExtractedEntry, ExtractionResult } from './synth/local-deterministic.js';
export { applySlice } from './slice/apply.js';
export type { ApplySliceOptions, ApplySliceResult, SourceChange, SkippedSource, SkipReason } from './slice/apply.js';
export { applyPlan } from './apply/apply-plan.js';
export { createJournal, journalPath, listJournalFiles, loadJournal, markCompleted, markFailed, markFilesWritten, markFileWritten, markRecovered } from './recovery/journal.js';
export { foldAdjudications, isIssueSuppressedByFold } from './adjudication/jsonl.js';
export type { RecoveryJournal, JournalFile, JournalStatus, FileWriteStatus } from './recovery/journal.js';
export { inspectRecovery } from './recovery/inspect.js';
export { cleanupTempFiles, findTempFiles } from './recovery/temp-files.js';
export type { RecoveryReport, RecoveryFileReport, RecoveryReportStatus, InspectRecoveryOptions } from './recovery/inspect.js';
export type { ApplyPlanOptions, ApplyPlanResult } from './apply/apply-plan.js';
export { buildPlan, COMPILER_VERSION, computeInputsHash } from './plan/build-plan.js';
export type { BuildPlanOptions } from './plan/build-plan.js';
export { runLintOnPage } from './lint/engine.js';
export { runLintSuite } from './lint/run-suite.js';
export type { LintSuiteResult, RunLintSuiteOptions } from './lint/run-suite.js';
export type { LintIssueDraft, LintPageInput } from './lint/engine.js';
export { fingerprintIssue } from './lint/fingerprint.js';
export { LINT_RULES, isBlockingRule, ruleHint, ruleLayer, ruleMessage, ruleSeverity } from './lint/rules.js';
export type { LintLayer, LintRuleId, LintSeverity } from './lint/rules.js';
export { normalizeClaims } from './claims/normalize.js';
export { detectConflicts } from './claims/conflict.js';
export { applyConflictDecision, isClaimRejected } from './adjudication/claims.js';
export { legacyEvidenceKey } from './claims/normalize.js';
export { computeStoredConflicts, conflictKeyOf } from './claims/conflicts-db.js';
export type { StoredConflict, StoredConflictClaim } from './claims/conflicts-db.js';
export { persistNormalizedClaims } from './claims/persist.js';
export { spaceCjk, hasCjk, buildMatchQuery } from './search/tokenize.js';
export { makeSnippet, toHits } from './search/search.js';
export type { SearchHit } from './search/search.js';
export { foldClaimDecisions, readClaimDecisions, renderAcceptedClaim } from './adjudication/claims.js';
export type { AcceptedClaim, ClaimDecisionSummary } from './adjudication/claims.js';
export type { Claim, ClaimConflict, ClaimDrop, Evidence, NormalizedClaims } from './claims/types.js';
export type { ClaimExtractor, ExtractionInput, ExtractionProvenance, ExtractionResult as LlmExtractionResult, HttpClientOptions, LlmProviderName, ProviderConfig, RawClaim, RawEvidence } from './ports/llm.js';
export type {
  BlockSnapshot,
  PageSnapshot,
  RunMode,
  RunSnapshot,
  RunStatus,
  SourceSnapshot,
  StorePort,
} from './ports/store.js';

/** S0 冻结的调度端口形状；驱动实现在 packages/storage。 */
export interface DatabasePort {
  execute(sql: string, parameters?: readonly unknown[]): Promise<void>;
  query<T extends Record<string, unknown>>(sql: string, parameters?: readonly unknown[]): Promise<readonly T[]>;
  transaction<T>(work: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
