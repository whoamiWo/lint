export const SCHEMA_VERSION = 8;

/**
 * 索引只存可重建数据。所有内容真源仍在 Markdown。
 * 删除本库后必须能由 sources/ + wiki/ 重建一致结果；计划是短期操作快照，可丢弃。
 */
export const MIGRATIONS: readonly { version: number; sql: readonly string[] }[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS meta (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL
       )`,
      `CREATE TABLE IF NOT EXISTS sources (
         path TEXT PRIMARY KEY,
         content_hash TEXT NOT NULL,
         size INTEGER NOT NULL,
         mtime_ms INTEGER NOT NULL,
         title TEXT,
         page_key TEXT
       )`,
      `CREATE TABLE IF NOT EXISTS pages (
         page_key TEXT PRIMARY KEY,
         path TEXT NOT NULL,
         content_hash TEXT NOT NULL,
         updated_at TEXT NOT NULL
       )`,
      `CREATE TABLE IF NOT EXISTS blocks (
         page_key TEXT NOT NULL,
         block_key TEXT NOT NULL,
         content_hash TEXT NOT NULL,
         PRIMARY KEY (page_key, block_key)
       )`,
      `CREATE TABLE IF NOT EXISTS runs (
         id TEXT PRIMARY KEY,
         mode TEXT NOT NULL,
         started_at TEXT NOT NULL,
         finished_at TEXT,
         status TEXT NOT NULL,
         summary TEXT NOT NULL
       )`,
    ],
  },
  {
    version: 2,
    sql: [
      `CREATE TABLE IF NOT EXISTS plans (
         id TEXT PRIMARY KEY,
         created_at TEXT NOT NULL,
         inputs_hash TEXT NOT NULL,
         status TEXT NOT NULL,
         plan_json TEXT NOT NULL
       )`,
      'CREATE INDEX IF NOT EXISTS idx_plans_created_at ON plans(created_at DESC)',
    ],
  },
  {
    version: 3,
    sql: [
      `CREATE TABLE IF NOT EXISTS lint_issues (
         id TEXT PRIMARY KEY,
         rule_id TEXT NOT NULL,
         severity TEXT NOT NULL,
         status TEXT NOT NULL,
         fingerprint TEXT NOT NULL UNIQUE,
         page_key TEXT NOT NULL,
         block_key TEXT,
         source_path TEXT,
         line INTEGER NOT NULL,
         message TEXT NOT NULL,
         hint TEXT NOT NULL,
         evidence TEXT NOT NULL,
         first_seen_at TEXT NOT NULL,
         last_seen_at TEXT NOT NULL,
         resolved_at TEXT
       )`,
      'CREATE INDEX IF NOT EXISTS idx_issues_page ON lint_issues(page_key)',
      'CREATE INDEX IF NOT EXISTS idx_issues_status ON lint_issues(status)',
    ],
  },
  {
    version: 4,
    sql: [
      `CREATE TABLE IF NOT EXISTS block_provenance (
         page_key TEXT NOT NULL,
         block_key TEXT NOT NULL,
         provider TEXT NOT NULL,
         model TEXT,
         prompt_version TEXT NOT NULL,
         input_hash TEXT NOT NULL,
         input_tokens INTEGER NOT NULL,
         output_tokens INTEGER NOT NULL,
         estimated_cost_usd REAL NOT NULL,
         generated_at TEXT NOT NULL,
         PRIMARY KEY (page_key, block_key)
       )`,
      `CREATE TABLE IF NOT EXISTS claims (
         claim_key TEXT PRIMARY KEY,
         page_key TEXT NOT NULL,
         block_key TEXT NOT NULL,
         text TEXT NOT NULL,
         source_path TEXT NOT NULL,
         start_line INTEGER NOT NULL,
         end_line INTEGER NOT NULL,
         provider TEXT NOT NULL,
         source_hash TEXT NOT NULL,
         confidence REAL,
         created_at TEXT NOT NULL
       )`,
      'CREATE INDEX IF NOT EXISTS idx_claims_page ON claims(page_key)',
    ],
  },
  {
    version: 5,
    sql: [
      // 冲突检测需要结构化三元组；旧行默认空串，不参与分组。
      "ALTER TABLE claims ADD COLUMN subject TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE claims ADD COLUMN predicate TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE claims ADD COLUMN object TEXT NOT NULL DEFAULT ''",
      'CREATE INDEX IF NOT EXISTS idx_claims_group ON claims(page_key, subject, predicate)',
    ],
  },
  {
    version: 6,
    sql: [
      // CJK 逐字空格后再索引：默认分词器无法切分中文，2 字查询会完全落空。
      `CREATE VIRTUAL TABLE IF NOT EXISTS page_fts USING fts5(
         page_key UNINDEXED,
         body,
         raw UNINDEXED
       )`,
    ],
  },
  {
    version: 7,
    sql: [
      // 可空：历史记录无法判断是否由远端降级，不能倒填伪造来源。
      'ALTER TABLE block_provenance ADD COLUMN fallback_from TEXT',
    ],
  },
  {
    version: 8,
    sql: [
      `CREATE TABLE block_provenance_v8 (
         page_key TEXT NOT NULL,
         block_key TEXT NOT NULL,
         source_path TEXT NOT NULL DEFAULT '',
         provider TEXT NOT NULL,
         model TEXT,
         fallback_from TEXT,
         prompt_version TEXT NOT NULL,
         input_hash TEXT NOT NULL,
         input_tokens INTEGER NOT NULL,
         output_tokens INTEGER NOT NULL,
         estimated_cost_usd REAL NOT NULL,
         generated_at TEXT NOT NULL,
         PRIMARY KEY (page_key, block_key, source_path)
       )`,
      `INSERT INTO block_provenance_v8(
         page_key, block_key, source_path, provider, model, fallback_from,
         prompt_version, input_hash, input_tokens, output_tokens, estimated_cost_usd, generated_at)
       SELECT page_key, block_key, '', provider, model, fallback_from,
         prompt_version, input_hash, input_tokens, output_tokens, estimated_cost_usd, generated_at
       FROM block_provenance`,
      'DROP TABLE block_provenance',
      'ALTER TABLE block_provenance_v8 RENAME TO block_provenance',
    ],
  },
];
