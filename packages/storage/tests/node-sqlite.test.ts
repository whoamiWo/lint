import { describe, expect, it } from 'vitest';
import { NodeSqliteDatabase } from '../src/db/node-sqlite';

describe('SQLite 封装', () => {
  it('内存库可建表、写入、读回', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY, value INTEGER NOT NULL)');
      await db.execute('INSERT INTO t (id, value) VALUES (?, ?)', ['a', 1]);
      const rows = await db.query<{ id: string; value: number }>('SELECT * FROM t');
      expect(rows).toEqual([{ id: 'a', value: 1 }]);
    } finally {
      await db.close();
    }
  });

  it('transaction 成功时提交', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
      await db.transaction(async () => {
        await db.execute('INSERT INTO t (id) VALUES (?)', ['x']);
      });
      expect(await db.query('SELECT * FROM t')).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('transaction 内抛错时回滚，不留半截数据', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
      await expect(
        db.transaction(async () => {
          await db.execute('INSERT INTO t (id) VALUES (?)', ['y']);
          throw new Error('中途失败');
        }),
      ).rejects.toThrow('中途失败');
      expect(await db.query('SELECT * FROM t')).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it('回滚之后仍可继续使用同一连接', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
      await db.transaction(async () => {
        throw new Error('失败');
      }).catch(() => undefined);
      await db.execute('INSERT INTO t (id) VALUES (?)', ['z']);
      expect(await db.query('SELECT * FROM t')).toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  it('嵌套事务失败只回滚内层，外层可继续提交', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
      await db.transaction(async () => {
        await db.execute('INSERT INTO t (id) VALUES (?)', ['outer']);
        await db.transaction(async () => {
          await db.execute('INSERT INTO t (id) VALUES (?)', ['inner']);
          throw new Error('内层失败');
        }).catch(() => undefined);
        await db.execute('INSERT INTO t (id) VALUES (?)', ['after']);
      });
      expect((await db.query<{ id: string }>('SELECT id FROM t ORDER BY id')).map((row) => row.id))
        .toEqual(['after', 'outer']);
    } finally {
      await db.close();
    }
  });

  it('独立事务等待前一个完成，成功结果不被外层回滚', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
      let started!: () => void;
      const firstStarted = new Promise<void>((resolve) => { started = resolve; });
      let release!: () => void;
      const mayFinish = new Promise<void>((resolve) => { release = resolve; });
      const first = db.transaction(async () => {
        await db.execute('INSERT INTO t (id) VALUES (?)', ['first']);
        started();
        await mayFinish;
        throw new Error('first failed');
      });
      await firstStarted;
      const second = db.transaction(async () => {
        await db.execute('INSERT INTO t (id) VALUES (?)', ['second']);
      });
      release();
      await expect(first).rejects.toThrow('first failed');
      await second;
      expect(await db.query('SELECT id FROM t')).toEqual([{ id: 'second' }]);
    } finally { await db.close(); }
  });

  it('空闲队列下直接 await 的嵌套事务仍是 SAVEPOINT', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
      await db.transaction(async () => {
        await db.execute('INSERT INTO t (id) VALUES (?)', ['outer']);
        await db.transaction(async () => {
          await db.execute('INSERT INTO t (id) VALUES (?)', ['inner']);
          throw new Error('inner failed');
        }).catch(() => undefined);
      });
      expect(await db.query('SELECT id FROM t')).toEqual([{ id: 'outer' }]);
    } finally { await db.close(); }
  });

  it('主键冲突映射为统一的 DB_ERROR', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    try {
      db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
      await db.execute('INSERT INTO t (id) VALUES (?)', ['a']);
      await expect(db.execute('INSERT INTO t (id) VALUES (?)', ['a'])).rejects.toMatchObject({ code: 'DB_ERROR' });
    } finally {
      await db.close();
    }
  });

  it('close 幂等并等待已排队写入完成', async () => {
    const db = new NodeSqliteDatabase(':memory:');
    db.execSync('CREATE TABLE t (id TEXT PRIMARY KEY)');
    const write = db.execute('INSERT INTO t (id) VALUES (?)', ['a']);
    await Promise.all([db.close(), db.close(), write]);
    await expect(db.execute('INSERT INTO t (id) VALUES (?)', ['b'])).rejects.toMatchObject({ code: 'DB_ERROR' });
  });
});
