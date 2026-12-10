import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store';
import { NodeSqliteDatabase } from '../src/db/node-sqlite';

describe('数据库错误边界与大批量来源', () => {
  it('关闭后的同步读取返回统一错误', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    await db.close();
    expect(() => db.allSync('SELECT 1 AS value')).toThrowError(expect.objectContaining({ code: 'DB_ERROR' }));
  });

  it('超过 SQLite 参数上限的来源仍能协调来源追踪', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    try {
      await store.reconcileProvenanceSources(Array.from({ length: 1001 }, (_, index) => `source-${index}.md`));
    } finally {
      await store.close();
    }
  });
});
