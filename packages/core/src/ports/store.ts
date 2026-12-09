export interface SourceSnapshot {
  /** POSIX 相对路径。 */
  path: string;
  contentHash: string;
  size: number;
  mtimeMs: number;
  title: string | null;
  pageKey: string | null;
}

export interface PageSnapshot {
  pageKey: string;
  /** 相对 wiki 根目录的 POSIX 路径。 */
  path: string;
  contentHash: string;
  updatedAt: string;
}

export interface BlockSnapshot {
  pageKey: string;
  blockKey: string;
  contentHash: string;
}

export interface PersistedPlan {
  id: string;
  createdAt: string;
  inputsHash: string;
  status: 'planned' | 'applying' | 'applied' | 'stale';
  json: string;
}

export interface BlockProvenanceRecord {
  pageKey: string;
  blockKey: string;
  /** claims 按来源分别记录；普通生成区块不使用该字段。 */
  sourcePath?: string;
  provider: string;
  model: string | null;
  /** 实际 provider 为降级实现时，记录原远端 provider；无降级则为空。 */
  fallbackFrom?: string;
  promptVersion: string;
  inputHash: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  generatedAt: string;
}

export interface ClaimRecord {
  claimKey: string;
  pageKey: string;
  blockKey: string;
  text: string;
  sourcePath: string;
  startLine: number;
  endLine: number;
  provider: string;
  sourceHash: string;
  confidence: number | null;
  createdAt: string;
  /** 冲突分组的三个结构化字段；恢复出来的行可为空串，不参与分组。 */
  subject: string;
  predicate: string;
  object: string;
}

export interface SearchDocMatch {
  pageKey: string;
  path: string;
  /** 原文字面内容，用于生成摘要。 */
  raw: string;
  /** FTS5 相关度，越小越相关。 */
  score: number;
}

export type LintIssueStatus = 'open' | 'muted' | 'resolved';

export interface LintIssueRecord {
  id: string;
  ruleId: string;
  severity: 'error' | 'warning' | 'info';
  status: LintIssueStatus;
  fingerprint: string;
  pageKey: string;
  blockKey: string | null;
  sourcePath: string | null;
  line: number;
  message: string;
  hint: string;
  evidence: string;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export interface NewLintIssue {
  ruleId: string;
  severity: 'error' | 'warning' | 'info';
  fingerprint: string;
  /** 旧版（含行号）指纹；存储层凭它把升级前落库的裁决迁移到新指纹。 */
  legacyFingerprint?: string;
  pageKey: string;
  blockKey: string | null;
  sourcePath: string | null;
  line: number;
  message: string;
  hint: string;
  evidence: string;
}

/** 仓库发现的规则 ID 与严重度，便于 storage 不依赖 core 规则表。 */

export type RunMode = 'scan' | 'apply' | 'plan';
export type RunStatus = 'running' | 'success' | 'failed';

export interface RunSnapshot {
  id: string;
  mode: RunMode;
  startedAt: string;
  finishedAt: string | null;
  status: RunStatus;
  summary: Record<string, unknown>;
}

/**
 * 仓储端口：core 只认这个接口，SQLite 实现放在 storage。
 * 所有实现必须保证：索引可删除后由 Markdown 重建。
 */
export interface StorePort {
  getSource(path: string): Promise<SourceSnapshot | undefined>;
  listSources(): Promise<SourceSnapshot[]>;
  upsertSource(source: SourceSnapshot): Promise<void>;
  deleteSource(path: string): Promise<void>;

  getPage(pageKey: string): Promise<PageSnapshot | undefined>;
  upsertPage(page: PageSnapshot): Promise<void>;
  listPages(): Promise<PageSnapshot[]>;
  /** 页面被删除后清理派生记录（blocks/provenance/claims/FTS），避免列表里出现幽灵页。 */
  deletePage(pageKey: string): Promise<void>;

  upsertBlock(block: BlockSnapshot): Promise<void>;
  listBlocks(pageKey: string): Promise<BlockSnapshot[]>;
  /** 按当前 Markdown 的区块集合收敛 blocks/provenance，清理已删除的自动区块。 */
  reconcileBlocks?(pageKey: string, blockKeys: readonly string[]): Promise<void>;
  upsertProvenance(record: BlockProvenanceRecord): Promise<void>;
  listProvenance(pageKey: string): Promise<BlockProvenanceRecord[]>;
  /** 来源消失时与该来源 claims 同步清理生成记录。 */
  deleteProvenanceBySource?(pageKey: string, blockKey: string, sourcePath: string): Promise<void>;
  /** 重建时按当前来源集合收敛所有页面下的候选生成记录。 */
  reconcileProvenanceSources?(sourcePaths: readonly string[]): Promise<void>;
  /**
   * 同步候选结论。
   * replace=true 时把该 (pageKey, blockKey) 下不在集合内的旧记录删除：
   * entries 区块以页面为准收敛；persist 的候选区块用默认的追加语义。
   */
  upsertClaims(
    pageKey: string,
    blockKey: string,
    claims: readonly ClaimRecord[],
    options?: { replace?: boolean },
  ): Promise<void>;
  listClaims(pageKey: string): Promise<ClaimRecord[]>;
  listAllClaims(): Promise<ClaimRecord[]>;
  /**
   * 删除某 (pageKey, blockKey) 下来源于指定来源文件的记录。
   * 候选抽取按来源逐个收敛；不提供时 persist 退化为追加语义。
   */
  deleteClaimsBySource?(pageKey: string, blockKey: string, sourcePath: string): Promise<void>;
  /** 原子收敛某来源的候选：删除与插入必须同事务，失败保留旧记录。 */
  replaceClaimsForSource?(pageKey: string, blockKey: string, sourcePath: string, claims: readonly ClaimRecord[]): Promise<void>;
  /** 增量写入或覆盖单个页面的全文索引。 */
  indexPageText(pageKey: string, path: string, raw: string): Promise<void>;
  /** 按 FTS5 MATCH 表达式检索，返回按相关度排序的页面。 */
  searchPages(matchQuery: string, limit?: number): Promise<SearchDocMatch[]>;
  /** 全量重建全文索引（用于 doctor --recover）。 */
  rebuildSearchIndex(entries: readonly { pageKey: string; path: string; raw: string }[]): Promise<void>;
  savePlan(plan: PersistedPlan): Promise<void>;
  getPlan(id: string): Promise<PersistedPlan | undefined>;
  listPlans(limit?: number): Promise<PersistedPlan[]>;
  updatePlanStatus(id: string, status: PersistedPlan['status']): Promise<void>;
  /** 原子抢占计划；只有 planned 能进入写入流程。 */
  claimPlan(id: string): Promise<boolean>;

  /** 单页扫描的同步与消失问题收口必须同一事务。 */
  reconcilePageIssues?(pageKey: string, issues: readonly NewLintIssue[], seenAt: string): Promise<{ created: number; reopened: number; resolved: number }>;
  /** 同指纹只更新 last_seen；muted 不被复活；resolved 会被重新打开。 */
  syncIssues(pageKey: string, issues: readonly NewLintIssue[], seenAt: string): Promise<{ created: number; reopened: number }>;
  /** 本次未出现的 open issue 标记为 resolved；muted 保持静默。 */
  resolveMissingIssues(pageKey: string, fingerprints: readonly string[], resolvedAt: string): Promise<number>;
  listIssues(filter?: { pageKey?: string; status?: LintIssueStatus }): Promise<LintIssueRecord[]>;
  getIssue(id: string): Promise<LintIssueRecord | undefined>;
  setIssueStatus(id: string, status: LintIssueStatus): Promise<void>;

  startRun(run: RunSnapshot): Promise<void>;
  finishRun(id: string, status: RunStatus, summary: Record<string, unknown>): Promise<void>;
  listRuns(limit?: number): Promise<RunSnapshot[]>;

  /** 可选事务边界；不支持事务的测试适配器保留顺序执行。 */
  transaction?: <T>(work: () => Promise<T>) => Promise<T>;
  close(): Promise<void>;
}
