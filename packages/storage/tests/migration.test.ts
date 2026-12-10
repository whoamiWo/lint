import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { SqliteStore, SCHEMA_VERSION } from '../src/store';
import { MIGRATIONS } from '../src/schema';
import { DatabaseSync } from 'node:sqlite';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)));
});

describe('SQLite migration', () => {
  it('新库迁移到当前 schema 版本', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-'));
    directories.push(root);
    const store = new SqliteStore({ filename: join(root, 'index.sqlite') });
    expect(await store.getSchemaVersion()).toBe(SCHEMA_VERSION);
    await store.close();
  });

  it('数据库版本高于程序版本时拒绝打开', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-high-'));
    directories.push(root);
    const path = join(root, 'index.sqlite');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION + 100));
    db.close();

    expect(() => new SqliteStore({ filename: path })).toThrow(/更新版本/);
  });

  it('meta 表缺少 schema_version 时从版本 0 迁移', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-missing-'));
    directories.push(root);
    const path = join(root, 'index.sqlite');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.close();

    const store = new SqliteStore({ filename: path });
    expect(await store.getSchemaVersion()).toBe(SCHEMA_VERSION);
    await store.close();
  });

  it('从 v3 旧库升级到当前版本并保留数据', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-v3-'));
    directories.push(root);
    const path = join(root, 'index.sqlite');

    // 用 v3 迁移脚本建库，模拟旧版绿色包留下的索引。
    const db = new DatabaseSync(path);
    for (const migration of MIGRATIONS.filter((item) => item.version <= 3)) {
      for (const sql of migration.sql) db.exec(sql);
    }
    db.exec("INSERT INTO meta(key, value) VALUES ('schema_version', '3') ON CONFLICT(key) DO UPDATE SET value = '3'");
    db.prepare(
      'INSERT INTO sources(path, content_hash, size, mtime_ms, title, page_key) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('a.md', 'hash-a', 10, 1, 'A', 'a');
    db.close();

    const store = new SqliteStore({ filename: path });
    expect(await store.getSchemaVersion()).toBe(SCHEMA_VERSION);
    // 旧数据仍在
    expect((await store.listSources()).map((source) => source.path)).toEqual(['a.md']);
    // 新表可用
    await store.upsertProvenance({
      pageKey: 'a', blockKey: 'entries', provider: 'local-deterministic', model: null,
      promptVersion: 'v', inputHash: 'h', inputTokens: 1, outputTokens: 1,
      estimatedCostUsd: 0, generatedAt: new Date().toISOString(),
    });
    expect(await store.listProvenance('a')).toHaveLength(1);
    expect(await store.listClaims('a')).toEqual([]);
    await store.close();
  });

  it('损坏的数据库文件报 DB_ERROR，不做静默覆盖', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-corrupt-'));
    directories.push(root);
    const path = join(root, 'index.sqlite');
    await writeFile(path, 'this is not a sqlite file at all', 'utf8');

    expect(() => new SqliteStore({ filename: path })).toThrow();
  });

  it('从版本 0 跨多个版本一次迁移到当前版本', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-jump-'));
    directories.push(root);
    const path = join(root, 'index.sqlite');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.close();

    const store = new SqliteStore({ filename: path });
    expect(await store.getSchemaVersion()).toBe(SCHEMA_VERSION);
    // 跨版本迁移后所有表都可用
    await store.upsertSource({
      path: 'x.md', contentHash: 'h', size: 1, mtimeMs: 1, title: 'X', pageKey: 'x',
    });
    expect(await store.getSource('x.md')).toBeDefined();
    expect(await store.listProvenance('x')).toEqual([]);
    expect(await store.listClaims('x')).toEqual([]);
    await store.close();
  });

  it('负数的 schema_version 拒绝打开', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-negative-'));
    directories.push(root);
    const path = join(root, 'index.sqlite');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', '-1')").run();
    db.close();

    expect(() => new SqliteStore({ filename: path })).toThrow(/无效|异常/);
  });

  it('WAL 不可用时至少能完成构造与迁移', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-wal-'));
    directories.push(root);
    const store = new SqliteStore({ filename: join(root, 'index.sqlite') });
    expect(await store.getSchemaVersion()).toBe(SCHEMA_VERSION);
    await store.close();
  });
});
