import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import type { DatabasePort } from '@lintwiki/core';

/**
 * node:sqlite 是同步 API，这里包成 Promise 以匹配 DatabasePort。
 * 选它的原因见 ADR-003：无原生模块依赖，单文件打包成本最低。
 *
 * 同步方法仅供 storage 内部（迁移）使用；core 只能看到异步的 DatabasePort。
 */
const transactionContext = new AsyncLocalStorage<symbol>();

export class NodeSqliteDatabase implements DatabasePort {
  readonly #db: DatabaseSync;
  #transactionDepth = 0;
  #writeQueue: Promise<void> = Promise.resolve();
  readonly #transactionOwner = Symbol('transaction');

  /** 记录实际使用的 journal mode，便于 doctor 与自检诊断。 */
  journalMode: 'wal' | 'delete' = 'delete';

  constructor(filename: string) {
    this.#db = new DatabaseSync(filename);
    // WAL 在部分网络盘/权限受限环境下不可用；降级比直接失败更有用。
    try {
      this.#db.exec('PRAGMA journal_mode = WAL;');
      this.journalMode = 'wal';
    } catch {
      this.journalMode = 'delete';
    }
    this.#db.exec('PRAGMA foreign_keys = ON;');
  }

  /** 内部使用：迁移与 DDL 需要同步执行。 */
  execSync(sql: string): void {
    this.#db.exec(sql);
  }

  runSync(sql: string, parameters: readonly unknown[] = []): { changes: number | bigint } {
    return this.#db.prepare(sql).run(...(parameters as never[]));
  }

  getSync<T extends Record<string, unknown>>(sql: string, parameters: readonly unknown[] = []): T | undefined {
    return this.#db.prepare(sql).get(...(parameters as never[])) as T | undefined;
  }

  allSync<T extends Record<string, unknown>>(sql: string, parameters: readonly unknown[] = []): T[] {
    return this.#db.prepare(sql).all(...(parameters as never[])) as unknown as T[];
  }

  async execute(sql: string, parameters: readonly unknown[] = []): Promise<void> {
    this.runSync(sql, parameters);
  }

  async query<T extends Record<string, unknown>>(
    sql: string,
    parameters: readonly unknown[] = [],
  ): Promise<readonly T[]> {
    return this.allSync<T>(sql, parameters);
  }

  get inTransaction(): boolean {
    return this.#transactionDepth > 0;
  }

  async transaction<T>(work: () => Promise<T>): Promise<T> {
    if (transactionContext.getStore() === this.#transactionOwner) return this.#runTransaction(work, true);
    // 单 SQLite 连接不能把交错的独立事务当作 SAVEPOINT。回调 await 时
    // 仍保持深度，使真实嵌套直接执行；其他独立调用则排到队尾。
    const previous = this.#writeQueue;
    let release!: () => void;
    this.#writeQueue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    // 已解析队列也会跨一次 await；异步上下文在此期间仍保留真实嵌套关系。
    if (transactionContext.getStore() === this.#transactionOwner) return this.#runTransaction(work, true);
    try {
      return await this.#runTransaction(work, false, true);
    } finally {
      release();
    }
  }

  async #runTransaction<T>(work: () => Promise<T>, nested: boolean, root = false): Promise<T> {
    const savepoint = `lintwiki_${this.#transactionDepth}`;
    this.#transactionDepth += 1;
    this.#db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN');
    try {
      const value = root
        ? await transactionContext.run(this.#transactionOwner, work)
        : await work();
      this.#db.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
      return value;
    } catch (error) {
      this.#db.exec(nested ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}` : 'ROLLBACK');
      throw error;
    } finally {
      this.#transactionDepth -= 1;
    }
  }

  async close(): Promise<void> {
    this.#db.close();
  }
}
