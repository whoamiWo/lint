import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SqliteStore } from '../src/store';
import { MIGRATIONS } from '../src/schema';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)));
});

describe('迁移失败的可读性（S7.44）', () => {
  it('schema 完整但 meta 缺 schema_version 行时，抛中文 DB_ERROR 而不是裸 sqlite 错误', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migrate-s744-'));
    directories.push(root);
    const path = join(root, 'index.sqlite');
    const db = new DatabaseSync(path);
    // 建全量 schema（模拟手工备份把 meta 表弄丢的场景），但不写 schema_version。
    for (const migration of MIGRATIONS) for (const sql of migration.sql) db.exec(sql);
    db.close();

    let failure: unknown;
    try {
      new SqliteStore({ filename: path });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeDefined();
    const message = failure instanceof Error ? failure.message : String(failure);
    expect((failure as { code?: string }).code).toBe('DB_ERROR');
    expect(message).not.toContain('duplicate column');
    expect(/本地索引数据异常|迁移/.test(message)).toBe(true);
  });
});
