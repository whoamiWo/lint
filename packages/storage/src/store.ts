import type {
  BlockProvenanceRecord,
  BlockSnapshot,
  ClaimRecord,
  LintIssueRecord,
  LintIssueStatus,
  NewLintIssue,
  PageSnapshot,
  PersistedPlan,
  RunSnapshot,
  RunStatus,
  SourceSnapshot,
  StorePort,
} from '@lintwiki/core/ports/store';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { NodeSqliteDatabase } from './db/node-sqlite.js';
import { isAbsolute } from 'node:path';
import { MIGRATIONS, SCHEMA_VERSION } from './schema.js';
import { LintWikiError } from '@lintwiki/core';
import { silenceKnownWarnings } from '@lintwiki/core/runtime/warnings';
import { spaceCjk } from '@lintwiki/core/search/tokenize';

interface Row extends Record<string, unknown> {}

function assertHistoryLimit(limit: number, operation: 'listRuns' | 'listPlans'): void {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new LintWikiError('CONFIG_INVALID', {
      detailMessage: '历史查询条数上限必须是正整数。',
      details: { operation, limit: String(limit) },
    });
  }
}

function persistedRelativePath(value: unknown, kind: '来源' | '页面' | '结论'): string {
  const path = String(value);
  if (path.length === 0 || isAbsolute(path) || /^[A-Za-z]:[\\/]/.test(path) || path.split(/[\\/]/).includes('..')) {
    throw new LintWikiError('DB_ERROR', { details: { reason: `${kind}路径不是安全的相对路径。`, path } });
  }
  return path;
}

function asSource(row: Row): SourceSnapshot {
  const path = persistedRelativePath(row.path, '来源');
  const size = Number(row.size);
  const mtimeMs = Number(row.mtime_ms);
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isFinite(mtimeMs) || mtimeMs < 0) {
    throw new LintWikiError('DB_ERROR', { details: { reason: '来源大小或时间非法。', path } });
  }
  return {
    path,
    contentHash: String(row.content_hash),
    size,
    mtimeMs,
    title: row.title === null ? null : String(row.title),
    pageKey: row.page_key === null ? null : String(row.page_key),
  };
}

function asPage(row: Row): PageSnapshot {
  return {
    pageKey: String(row.page_key),
    path: persistedRelativePath(row.path, '页面'),
    contentHash: String(row.content_hash),
    updatedAt: String(row.updated_at),
  };
}

function asBlock(row: Row): BlockSnapshot {
  return {
    pageKey: String(row.page_key),
    blockKey: String(row.block_key),
    contentHash: String(row.content_hash),
  };
}

function asRun(row: Row): RunSnapshot {
  let summary: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(String(row.summary));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('summary is not an object');
    summary = parsed as Record<string, unknown>;
  } catch (error) {
    // 损坏的持久化数据是 DB_ERROR，不是裸 SyntaxError 冒到 API 变成 500 INTERNAL。
    throw new LintWikiError('DB_ERROR', {
      detailMessage: '运行记录的 summary 不是合法 JSON 对象。',
      details: { runId: String(row.id) },
      cause: error,
    });
  }
  if (row.mode !== 'scan' && row.mode !== 'plan' && row.mode !== 'apply') {
    throw new LintWikiError('DB_ERROR', { details: { reason: '运行模式非法。', runId: String(row.id) } });
  }
  if (row.status !== 'success' && row.status !== 'failed' && row.status !== 'running') {
    throw new LintWikiError('DB_ERROR', { details: { reason: '运行状态非法。', runId: String(row.id) } });
  }
  return {
    id: String(row.id),
    mode: row.mode,
    startedAt: String(row.started_at),
    finishedAt: row.finished_at === null ? null : String(row.finished_at),
    status: row.status,
    summary,
  };
}

function asPlan(row: Row): PersistedPlan {
  if (row.status !== 'applied' && row.status !== 'stale' && row.status !== 'planned' && row.status !== 'applying') {
    throw new LintWikiError('DB_ERROR', { details: { reason: '计划状态非法。', status: String(row.status) } });
  }
  const status = row.status;
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    inputsHash: String(row.inputs_hash),
    status,
    json: String(row.plan_json),
  };
}

function asIssue(row: Row): LintIssueRecord {
  const line = Number(row.line);
  if (!Number.isSafeInteger(line) || line < 1) {
    throw new LintWikiError('DB_ERROR', { details: { reason: '问题行号非法。', issueId: String(row.id) } });
  }
  if (row.severity !== 'error' && row.severity !== 'warning' && row.severity !== 'info') {
    throw new LintWikiError('DB_ERROR', { details: { reason: '问题严重度非法。', issueId: String(row.id), severity: String(row.severity) } });
  }
  if (row.status !== 'open' && row.status !== 'muted' && row.status !== 'resolved') {
    throw new LintWikiError('DB_ERROR', { details: { reason: '问题状态非法。', issueId: String(row.id), status: String(row.status) } });
  }
  const severity = row.severity;
  const status: LintIssueStatus = row.status;
  return {
    id: String(row.id),
    ruleId: String(row.rule_id),
    severity,
    status,
    fingerprint: String(row.fingerprint),
    pageKey: String(row.page_key),
    blockKey: row.block_key === null ? null : String(row.block_key),
    sourcePath: row.source_path === null ? null : String(row.source_path),
    line,
    message: String(row.message),
    hint: String(row.hint),
    evidence: String(row.evidence),
    firstSeenAt: String(row.first_seen_at),
    lastSeenAt: String(row.last_seen_at),
    resolvedAt: row.resolved_at === null ? null : String(row.resolved_at),
  };
}

export interface SqliteStoreOptions {
  filename: string;
}

function asClaim(row: Row): ClaimRecord {
  const startLine = Number(row.start_line);
  const endLine = Number(row.end_line);
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine) {
    throw new LintWikiError('DB_ERROR', { details: { reason: '结论来源行号非法。', claimKey: String(row.claim_key) } });
  }
  const confidence = row.confidence === null ? null : Number(row.confidence);
  if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
    throw new LintWikiError('DB_ERROR', { details: { reason: '结论置信度非法。', claimKey: String(row.claim_key), confidence: String(row.confidence) } });
  }
  return {
    claimKey: String(row.claim_key), pageKey: String(row.page_key), blockKey: String(row.block_key),
    text: String(row.text), sourcePath: persistedRelativePath(row.source_path, '结论'), startLine,
    endLine, provider: String(row.provider), sourceHash: String(row.source_hash),
    confidence, createdAt: String(row.created_at),
    subject: String(row.subject ?? ''), predicate: String(row.predicate ?? ''), object: String(row.object ?? ''),
  };
}

export class SqliteStore implements StorePort {
  readonly #db: NodeSqliteDatabase;

  constructor(options: SqliteStoreOptions) {
    if (options.filename !== ':memory:') mkdirSync(dirname(options.filename), { recursive: true });
    // node:sqlite 的 ExperimentalWarning 在首次 new DatabaseSync 时才发出；
    // 在 storage 构造器兜底，确保 tsx 静态 import 顺序也不会漏掉。
    silenceKnownWarnings();
    let db: NodeSqliteDatabase | undefined;
    try {
      db = new NodeSqliteDatabase(options.filename);
      this.#db = db;
      this.#migrateSync();
    } catch (error) {
      // 构造失败不能让已打开的句柄泄漏；否则 Windows 无法删除损坏索引重试。
      if (db) db.closeSync();
      if (error instanceof LintWikiError) throw error;
      // 打开/读取损坏索引也遵守 DB_ERROR 契约，不能泄漏裸 sqlite 错误。
      throw new LintWikiError('DB_ERROR', {
        detailMessage: '无法打开本地索引；文件可能损坏。请删除 .lintwiki/index.sqlite 后重新运行（会重建索引，不改 Markdown）。',
        cause: error,
      });
    }
  }

  #migrateSync(): void {
    const hasMeta = this.#db.getSync<Row>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'",
    );
    const current = hasMeta
      ? Number(this.#db.getSync<Row>("SELECT value FROM meta WHERE key = 'schema_version'")?.value ?? 0)
      : 0;
    if (!Number.isInteger(current) || current < 0) {
      throw new LintWikiError('DB_ERROR', { details: { reason: 'schema_version 无效。' } });
    }
    if (current > SCHEMA_VERSION) {
      throw new LintWikiError('DB_ERROR', {
        details: { reason: '数据库由更新版本创建。', databaseVersion: current, supportedVersion: SCHEMA_VERSION },
        detailMessage: '数据库由更新版本创建。',
      });
    }
    for (const migration of MIGRATIONS) {
      if (migration.version <= current) continue;
      this.#db.execSync('BEGIN');
      try {
        for (const sql of migration.sql) this.#db.execSync(sql);
        if (migration.version === 6) {
          // FTS 是派生索引：升级不能把已有页面留在表外，必须直接可搜。
          const pages = this.#db.allSync<Row>('SELECT page_key FROM pages ORDER BY page_key');
          for (const page of pages) {
            this.#db.runSync(
              'INSERT INTO page_fts(page_key, body, raw) VALUES (?, ?, ?)',
              [String(page.page_key), spaceCjk(String(page.page_key)), String(page.page_key)],
            );
          }
        }
        this.#db.runSync(
          "INSERT INTO meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          [String(migration.version)],
        );
        this.#db.execSync('COMMIT');
      } catch (error) {
        this.#db.execSync('ROLLBACK');
        // 裸 sqlite 错误（duplicate column name 等）会直接冒到用户面前，
        // 违反错误码契约；统一包成可读的 DB_ERROR，并说明最常见成因。
        throw new LintWikiError('DB_ERROR', {
          details: { reason: '本地索引数据异常，迁移失败。', migrationVersion: migration.version },
          detailMessage: '本地索引数据异常，迁移失败。请删除 .lintwiki/index.sqlite 后重新运行（会重建索引，不改 Markdown）。',
          cause: error,
        });
      }
    }
  }

  async transaction<T>(work: () => Promise<T>): Promise<T> {
    return this.#db.transaction(work);
  }

  async #write<T>(work: () => Promise<T>): Promise<T> {
    return this.#db.write(work);
  }

  async #atomic<T>(work: () => Promise<T>): Promise<T> {
    // inTransaction 是连接级全局状态，不能代表当前异步调用属于该事务。
    // transaction 用 AsyncLocalStorage 识别真实嵌套，并把独立写入排入写队列。
    return this.transaction(work);
  }

  async getSchemaVersion(): Promise<number> {
    const row = this.#db.getSync<Row>("SELECT value FROM meta WHERE key = 'schema_version'");
    return Number(row?.value ?? 0);
  }

  async getSource(path: string): Promise<SourceSnapshot | undefined> {
    const row = this.#db.getSync<Row>('SELECT * FROM sources WHERE path = ?', [path]);
    return row ? asSource(row) : undefined;
  }

  async listSources(): Promise<SourceSnapshot[]> {
    return this.#db.allSync<Row>('SELECT * FROM sources ORDER BY path').map(asSource);
  }

  async upsertSource(source: SourceSnapshot): Promise<void> {
    await this.#write(async () => {
      this.#db.runSync(
      `INSERT INTO sources(path, content_hash, size, mtime_ms, title, page_key)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET content_hash=excluded.content_hash, size=excluded.size,
         mtime_ms=excluded.mtime_ms, title=excluded.title, page_key=excluded.page_key`,
      [source.path, source.contentHash, source.size, source.mtimeMs, source.title, source.pageKey],
    );
    });
  }

  async deleteSource(path: string): Promise<void> {
    await this.#write(async () => { this.#db.runSync('DELETE FROM sources WHERE path = ?', [path]); });
  }

  async getPage(pageKey: string): Promise<PageSnapshot | undefined> {
    const row = this.#db.getSync<Row>('SELECT * FROM pages WHERE page_key = ?', [pageKey]);
    return row ? asPage(row) : undefined;
  }

  async upsertPage(page: PageSnapshot): Promise<void> {
    await this.#write(async () => {
      this.#db.runSync(
      `INSERT INTO pages(page_key, path, content_hash, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(page_key) DO UPDATE SET path=excluded.path, content_hash=excluded.content_hash, updated_at=excluded.updated_at`,
      [page.pageKey, page.path, page.contentHash, page.updatedAt],
    );
    });
  }

  async deletePage(pageKey: string): Promise<void> {
    // 无 FK 级联（claims/issues 有历史价值，单独处理）：派生记录一并清掉。
    await this.#atomic(async () => {
      this.#db.runSync('DELETE FROM blocks WHERE page_key = ?', [pageKey]);
      this.#db.runSync('DELETE FROM block_provenance WHERE page_key = ?', [pageKey]);
      this.#db.runSync('DELETE FROM claims WHERE page_key = ?', [pageKey]);
      this.#db.runSync('DELETE FROM page_fts WHERE page_key = ?', [pageKey]);
      this.#db.runSync('DELETE FROM pages WHERE page_key = ?', [pageKey]);
    });
  }

  async listPages(): Promise<PageSnapshot[]> {
    return this.#db.allSync<Row>('SELECT * FROM pages ORDER BY page_key').map(asPage);
  }

  async upsertBlock(block: BlockSnapshot): Promise<void> {
    await this.#write(async () => {
      this.#db.runSync(
      `INSERT INTO blocks(page_key, block_key, content_hash) VALUES (?, ?, ?)
       ON CONFLICT(page_key, block_key) DO UPDATE SET content_hash=excluded.content_hash`,
      [block.pageKey, block.blockKey, block.contentHash],
    );
    });
  }

  async listBlocks(pageKey: string): Promise<BlockSnapshot[]> {
    return this.#db
      .allSync<Row>('SELECT * FROM blocks WHERE page_key = ? ORDER BY block_key', [pageKey])
      .map(asBlock);
  }

  async reconcileBlocks(pageKey: string, blockKeys: readonly string[]): Promise<void> {
    const existing = await this.listBlocks(pageKey);
    const kept = new Set(blockKeys);
    await this.#atomic(async () => {
      for (const block of existing) {
        if (kept.has(block.blockKey)) continue;
        this.#db.runSync('DELETE FROM blocks WHERE page_key = ? AND block_key = ?', [pageKey, block.blockKey]);
        this.#db.runSync('DELETE FROM block_provenance WHERE page_key = ? AND block_key = ?', [pageKey, block.blockKey]);
        this.#db.runSync('DELETE FROM claims WHERE page_key = ? AND block_key = ?', [pageKey, block.blockKey]);
      }
    });
  }

  async upsertProvenance(record: BlockProvenanceRecord): Promise<void> {
    await this.#write(async () => {
      this.#db.runSync(
      `INSERT INTO block_provenance(page_key, block_key, source_path, provider, model, fallback_from, prompt_version, input_hash,
         input_tokens, output_tokens, estimated_cost_usd, generated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(page_key, block_key, source_path) DO UPDATE SET provider=excluded.provider, model=excluded.model,
         fallback_from=excluded.fallback_from, prompt_version=excluded.prompt_version, input_hash=excluded.input_hash,
         input_tokens=excluded.input_tokens, output_tokens=excluded.output_tokens,
         estimated_cost_usd=excluded.estimated_cost_usd, generated_at=excluded.generated_at`,
      [record.pageKey, record.blockKey, record.sourcePath ?? '', record.provider, record.model, record.fallbackFrom ?? null,
        record.promptVersion, record.inputHash, record.inputTokens, record.outputTokens, record.estimatedCostUsd, record.generatedAt],
    );
    });
  }

  async deleteProvenanceBySource(pageKey: string, blockKey: string, sourcePath: string): Promise<void> {
    await this.#write(async () => { this.#db.runSync('DELETE FROM block_provenance WHERE page_key = ? AND block_key = ? AND source_path = ?', [
      pageKey, blockKey, sourcePath,
    ]); });
  }

  async reconcileProvenanceSources(sourcePaths: readonly string[]): Promise<void> {
    await this.#write(async () => {
      if (sourcePaths.length === 0) {
        this.#db.runSync(`DELETE FROM block_provenance WHERE block_key = 'claims' AND source_path <> ''`);
        return;
      }
      // SQLite 对单次语句的变量数有上限；临时表不受 NOT IN 参数列表大小限制。
      this.#db.execSync('CREATE TEMP TABLE IF NOT EXISTS lintwiki_live_sources(source_path TEXT PRIMARY KEY) WITHOUT ROWID');
      this.#db.runSync('DELETE FROM temp.lintwiki_live_sources');
      for (const sourcePath of sourcePaths) this.#db.runSync('INSERT INTO temp.lintwiki_live_sources(source_path) VALUES (?)', [sourcePath]);
      this.#db.runSync(`DELETE FROM block_provenance WHERE block_key = 'claims' AND source_path <> ''
        AND source_path NOT IN (SELECT source_path FROM temp.lintwiki_live_sources)`);
      this.#db.runSync('DELETE FROM temp.lintwiki_live_sources');
    });
  }

  async listProvenance(pageKey: string): Promise<BlockProvenanceRecord[]> {
    const rows = this.#db.allSync<Row>('SELECT * FROM block_provenance WHERE page_key = ? ORDER BY block_key', [pageKey]);
    return rows.map((row) => {
      const inputTokens = Number(row.input_tokens);
      const outputTokens = Number(row.output_tokens);
      const estimatedCostUsd = Number(row.estimated_cost_usd);
      if (!Number.isSafeInteger(inputTokens) || inputTokens < 0 ||
          !Number.isSafeInteger(outputTokens) || outputTokens < 0 ||
          !Number.isFinite(estimatedCostUsd) || estimatedCostUsd < 0) {
        throw new LintWikiError('DB_ERROR', { details: { reason: '来源追踪 token 或成本非法。', pageKey: String(row.page_key) } });
      }
      return {
      pageKey: String(row.page_key), blockKey: String(row.block_key),
      sourcePath: row.source_path === null || row.source_path === '' ? undefined : String(row.source_path), provider: String(row.provider),
      model: row.model === null ? null : String(row.model),
      fallbackFrom: row.fallback_from === null ? undefined : String(row.fallback_from), promptVersion: String(row.prompt_version),
      inputHash: String(row.input_hash), inputTokens, outputTokens,
      estimatedCostUsd, generatedAt: String(row.generated_at),
      };
    });
  }

  async upsertClaims(
    pageKey: string,
    blockKey: string,
    claims: readonly ClaimRecord[],
    options: { replace?: boolean } = {},
  ): Promise<void> {
    await this.#atomic(async () => {
      if (options.replace) {
        // 删除与插入同一事务：中途失败不能把旧结论永久删掉。
        const keep = claims.map((claim) => claim.claimKey);
        const placeholders = keep.map(() => '?').join(',');
        const sql = keep.length === 0
          ? 'DELETE FROM claims WHERE page_key = ? AND block_key = ?'
          : `DELETE FROM claims WHERE page_key = ? AND block_key = ? AND claim_key NOT IN (${placeholders})`;
        this.#db.runSync(sql, [pageKey, blockKey, ...keep]);
      }
      for (const claim of claims) {
        this.#db.runSync(
        `INSERT INTO claims(claim_key, page_key, block_key, text, source_path, start_line, end_line,
           provider, source_hash, confidence, created_at, subject, predicate, object)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(claim_key) DO UPDATE SET page_key=excluded.page_key, block_key=excluded.block_key,
           text=excluded.text, source_path=excluded.source_path, start_line=excluded.start_line,
           end_line=excluded.end_line, provider=excluded.provider, source_hash=excluded.source_hash,
           confidence=excluded.confidence, created_at=excluded.created_at, subject=excluded.subject,
           predicate=excluded.predicate, object=excluded.object`,
        [claim.claimKey, pageKey, blockKey, claim.text, claim.sourcePath, claim.startLine, claim.endLine,
          claim.provider, claim.sourceHash, claim.confidence, claim.createdAt,
          claim.subject, claim.predicate, claim.object],
        );
      }
    });
  }

  async replaceClaimsForSource(
    pageKey: string,
    blockKey: string,
    sourcePath: string,
    claims: readonly ClaimRecord[],
  ): Promise<void> {
    await this.#atomic(async () => {
      await this.deleteClaimsBySource(pageKey, blockKey, sourcePath);
      for (const claim of claims) {
        this.#db.runSync(
          `INSERT INTO claims(claim_key, page_key, block_key, text, source_path, start_line, end_line,
             provider, source_hash, confidence, created_at, subject, predicate, object)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(claim_key) DO UPDATE SET page_key=excluded.page_key, block_key=excluded.block_key,
             text=excluded.text, source_path=excluded.source_path, start_line=excluded.start_line,
             end_line=excluded.end_line, provider=excluded.provider, source_hash=excluded.source_hash,
             confidence=excluded.confidence, created_at=excluded.created_at, subject=excluded.subject,
             predicate=excluded.predicate, object=excluded.object`,
          [claim.claimKey, pageKey, blockKey, claim.text, claim.sourcePath, claim.startLine, claim.endLine,
            claim.provider, claim.sourceHash, claim.confidence, claim.createdAt,
            claim.subject, claim.predicate, claim.object],
        );
      }
    });
  }

  async deleteClaimsBySource(pageKey: string, blockKey: string, sourcePath: string): Promise<void> {
    await this.#write(async () => { this.#db.runSync('DELETE FROM claims WHERE page_key = ? AND block_key = ? AND source_path = ?', [
      pageKey,
      blockKey,
      sourcePath,
    ]); });
  }

  async listClaims(pageKey: string): Promise<ClaimRecord[]> {
    const rows = this.#db.allSync<Row>('SELECT * FROM claims WHERE page_key = ? ORDER BY start_line, claim_key', [pageKey]);
    return rows.map(asClaim);
  }

  async listAllClaims(): Promise<ClaimRecord[]> {
    const rows = this.#db.allSync<Row>('SELECT * FROM claims ORDER BY page_key, start_line, claim_key');
    return rows.map(asClaim);
  }

  async indexPageText(pageKey: string, path: string, raw: string): Promise<void> {
    await this.#atomic(async () => {
      this.#db.runSync('DELETE FROM page_fts WHERE page_key = ?', [pageKey]);
      this.#db.runSync('INSERT INTO page_fts(page_key, body, raw) VALUES (?, ?, ?)', [pageKey, spaceCjk(raw), raw]);
    });
  }

  async searchPages(matchQuery: string, limit = 50): Promise<import('@lintwiki/core/ports/store').SearchDocMatch[]> {
    // limit 必须是正整数：NaN / 小数会让 SQLite 直接抛 datatype mismatch，
    // 未包装就逃出 store，调用方拿不到 LintWikiError（违反错误码契约）。
    if (!Number.isInteger(limit) || limit < 1) {
      throw new LintWikiError('CONFIG_INVALID', {
        detailMessage: `搜索条数上限必须是正整数，收到 ${String(limit)}。`,
        details: { limit: String(limit) },
      });
    }
    let rows: Row[];
    try {
      rows = this.#db.allSync<Row>(
      'SELECT page_fts.page_key, pages.path, page_fts.raw, bm25(page_fts) AS score FROM page_fts JOIN pages ON pages.page_key = page_fts.page_key WHERE page_fts MATCH ? ORDER BY score, page_fts.rowid LIMIT ?',
      [matchQuery, Math.min(limit, 200)],
    );
    } catch (error) {
      throw new LintWikiError('DB_ERROR', { cause: error, detailMessage: '搜索索引不可用，请运行 lintwiki doctor --repair-index 后重试。' });
    }
    return rows.map((row) => ({
      pageKey: String(row.page_key),
      path: persistedRelativePath(row.path, '页面'),
      raw: String(row.raw),
      score: Number(row.score),
    }));
  }

  async rebuildSearchIndex(entries: readonly { pageKey: string; path: string; raw: string }[]): Promise<void> {
    await this.#atomic(async () => {
      this.#db.execSync('DELETE FROM page_fts');
      for (const entry of entries) {
        this.#db.runSync('INSERT INTO page_fts(page_key, body, raw) VALUES (?, ?, ?)', [entry.pageKey, spaceCjk(entry.raw), entry.raw]);
      }
    });
  }

  async startRun(run: RunSnapshot): Promise<void> {
    await this.#write(async () => {
      this.#db.runSync(
      'INSERT INTO runs(id, mode, started_at, finished_at, status, summary) VALUES (?, ?, ?, ?, ?, ?)',
      [run.id, run.mode, run.startedAt, run.finishedAt, run.status, JSON.stringify(run.summary)],
    );
    });
  }

  async finishRun(id: string, status: RunStatus, summary: Record<string, unknown>): Promise<void> {
    await this.#write(async () => {
      const result = this.#db.runSync(
      'UPDATE runs SET finished_at = ?, status = ?, summary = ? WHERE id = ?',
      [new Date().toISOString(), status, JSON.stringify(summary), id],
    );
    if (Number(result.changes) !== 1) {
      throw new LintWikiError('DB_ERROR', {
        detailMessage: '运行记录不存在，无法标记完成。', details: { runId: id },
      });
    }
    });
  }

  async listRuns(limit = 50): Promise<RunSnapshot[]> {
    assertHistoryLimit(limit, 'listRuns');
    return this.#db
      .allSync<Row>('SELECT * FROM runs ORDER BY started_at DESC LIMIT ?', [limit])
      .map(asRun);
  }

  async savePlan(plan: PersistedPlan): Promise<void> {
    await this.#write(async () => {
      this.#db.runSync(
      `INSERT INTO plans(id, created_at, inputs_hash, status, plan_json) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET created_at=excluded.created_at, inputs_hash=excluded.inputs_hash,
         status=excluded.status, plan_json=excluded.plan_json`,
      [plan.id, plan.createdAt, plan.inputsHash, plan.status, plan.json],
    );
    });
  }

  async getPlan(id: string): Promise<PersistedPlan | undefined> {
    const row = this.#db.getSync<Row>('SELECT * FROM plans WHERE id = ?', [id]);
    return row ? asPlan(row) : undefined;
  }

  async listPlans(limit = 20): Promise<PersistedPlan[]> {
    assertHistoryLimit(limit, 'listPlans');
    return this.#db
      .allSync<Row>('SELECT * FROM plans ORDER BY created_at DESC LIMIT ?', [limit])
      .map(asPlan);
  }

  async updatePlanStatus(id: string, status: PersistedPlan['status']): Promise<void> {
    await this.#write(async () => { this.#db.runSync('UPDATE plans SET status = ? WHERE id = ?', [status, id]); });
  }

  async claimPlan(id: string): Promise<boolean> {
    return this.#write(async () => {
      const result = this.#db.runSync("UPDATE plans SET status = 'applying' WHERE id = ? AND status = 'planned'", [id]);
      return Number(result.changes) === 1;
    });
  }

  async syncIssues(
    pageKey: string,
    issues: readonly NewLintIssue[],
    seenAt: string,
  ): Promise<{ created: number; reopened: number }> {
    return this.#atomic(async () => this.#syncIssues(issues, seenAt));
  }

  #syncIssues(
    issues: readonly NewLintIssue[],
    seenAt: string,
  ): { created: number; reopened: number } {
    let created = 0;
    let reopened = 0;
    for (const issue of issues) {
      let existing = this.#db.getSync<Row>('SELECT * FROM lint_issues WHERE fingerprint = ?', [
        issue.fingerprint,
      ]);
      if (existing === undefined && issue.legacyFingerprint !== undefined) {
        // 升级过渡：旧版本的指纹含行号，同一问题在旧库里存的是另一个指纹。
        // 找到就把这一行改写为新指纹，人工裁决（muted）随行保留，不必让用户重新忽略一次。
        existing = this.#db.getSync<Row>('SELECT * FROM lint_issues WHERE fingerprint = ?', [
          issue.legacyFingerprint,
        ]);
      }
      if (existing === undefined) {
        this.#db.runSync(
          `INSERT INTO lint_issues(id, rule_id, severity, status, fingerprint, page_key, block_key,
             source_path, line, message, hint, evidence, first_seen_at, last_seen_at, resolved_at)
           VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          [
            randomUUID(),
            issue.ruleId,
            issue.severity,
            issue.fingerprint,
            issue.pageKey,
            issue.blockKey,
            issue.sourcePath,
            issue.line,
            issue.message,
            issue.hint,
            issue.evidence,
            seenAt,
            seenAt,
          ],
        );
        created += 1;
        continue;
      }

      const wasResolved = existing.status === 'resolved';
      const isMuted = existing.status === 'muted';
      this.#db.runSync(
        `UPDATE lint_issues
           SET last_seen_at = ?, line = ?, message = ?, hint = ?, evidence = ?, block_key = ?, source_path = ?,
               fingerprint = ?, severity = ?,
               status = CASE WHEN status = 'muted' THEN 'muted' ELSE 'open' END,
               resolved_at = CASE WHEN status = 'muted' THEN resolved_at ELSE NULL END
         WHERE fingerprint = ?`,
        [
          seenAt,
          issue.line,
          issue.message,
          issue.hint,
          issue.evidence,
          issue.blockKey,
          issue.sourcePath,
          issue.fingerprint,
          issue.severity,
          existing.fingerprint,
        ],
      );
      if (wasResolved && !isMuted) reopened += 1;
    }
    return { created, reopened };
  }

  async reconcilePageIssues(
    pageKey: string,
    issues: readonly NewLintIssue[],
    seenAt: string,
  ): Promise<{ created: number; reopened: number; resolved: number }> {
    return this.#atomic(async () => {
      const synced = this.#syncIssues(issues, seenAt);
      const resolved = this.#resolveMissingIssues(pageKey, issues.map((issue) => issue.fingerprint), seenAt);
      return { ...synced, resolved };
    });
  }

  async resolveMissingIssues(
    pageKey: string,
    fingerprints: readonly string[],
    resolvedAt: string,
  ): Promise<number> {
    return this.#write(async () => this.#resolveMissingIssues(pageKey, fingerprints, resolvedAt));
  }

  #resolveMissingIssues(
    pageKey: string,
    fingerprints: readonly string[],
    resolvedAt: string,
  ): number {
    const placeholders = fingerprints.map(() => '?').join(',');
    const sql =
      fingerprints.length === 0
        ? `UPDATE lint_issues SET status = 'resolved', resolved_at = ? WHERE page_key = ? AND status = 'open'`
        : `UPDATE lint_issues SET status = 'resolved', resolved_at = ? WHERE page_key = ? AND status = 'open' AND fingerprint NOT IN (${placeholders})`;
    const before = this.#db.getSync<Row>(
      `SELECT COUNT(*) AS count FROM lint_issues WHERE page_key = ? AND status = 'open'`,
      [pageKey],
    );
    this.#db.runSync(sql, [resolvedAt, pageKey, ...fingerprints]);
    const after = this.#db.getSync<Row>(
      `SELECT COUNT(*) AS count FROM lint_issues WHERE page_key = ? AND status = 'open'`,
      [pageKey],
    );
    return Math.max(0, Number(before?.count ?? 0) - Number(after?.count ?? 0));
  }

  async listIssues(filter: { pageKey?: string; status?: LintIssueStatus } = {}): Promise<LintIssueRecord[]> {
    const clauses: string[] = [];
    const parameters: unknown[] = [];
    if (filter.pageKey !== undefined) {
      clauses.push('page_key = ?');
      parameters.push(filter.pageKey);
    }
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      parameters.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.#db
      .allSync<Row>(`SELECT * FROM lint_issues ${where} ORDER BY page_key, line`, parameters)
      .map(asIssue);
  }

  async getIssue(id: string): Promise<LintIssueRecord | undefined> {
    const row = this.#db.getSync<Row>('SELECT * FROM lint_issues WHERE id = ?', [id]);
    return row ? asIssue(row) : undefined;
  }

  async setIssueStatus(id: string, status: LintIssueStatus): Promise<void> {
    await this.#write(async () => {
      this.#db.runSync(
      'UPDATE lint_issues SET status = ?, resolved_at = CASE WHEN ? = \'resolved\' THEN ? ELSE NULL END WHERE id = ?',
      [status, status, new Date().toISOString(), id],
    );
    });
  }

  async close(): Promise<void> {
    await this.#db.close();
  }
}

export { SCHEMA_VERSION } from './schema.js';
