import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';

describe('初始化失败资源释放', () => {
  it('迁移失败后句柄关闭，Windows 可立即删除损坏索引', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-migration-close-'));
    const filename = join(root, 'index.sqlite');
    try {
      const db = new DatabaseSync(filename);
      db.exec("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('schema_version', '1');");
      db.close();
      expect(() => new SqliteStore({ filename })).toThrow();
      await expect(rm(filename, { force: true })).resolves.toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
