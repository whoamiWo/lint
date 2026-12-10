import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import type { DatabasePort } from '@lintwiki/core';
import { LintWikiError } from '@lintwiki/core';

function dbError(error: unknown): LintWikiError {
  if (error instanceof LintWikiError) return error;
  return new LintWikiError('DB_ERROR', { cause: error, detailMessage: '本地索引读写失败，请运行 lintwiki doctor 检查。' });
}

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
  #closed = false;
  #closePromise?: Promise<void>;
  readonly #transactionOwner = Symbol('transaction');

  /** 记录实际使用的 journal mode，便于 doctor 与自检诊断。 */
  journalMode: 'wal' | 'delete' = 'delete';

  constructor(filename: string) {
    const db = new DatabaseSync(filename);
    this.#db = db;
    try {
      try {
        db.exec('PRAGMA journal_mode = WAL;');
        this.journalMode = 'wal';
      } catch {
        this.journalMode = 'delete';
      }
      db.exec('PRAGMA foreign_keys = ON;');
    } catch (error) {
      try { db.close(); } catch { /* 保留初始化错误。 */ }
      throw error;
    }
  }

  /** 内部使用：迁移与 DDL 需要同步执行。 */
  execSync(sql: string): void {
    try { this.#db.exec(sql); } catch (error) { throw dbError(error); }
  }

  runSync(sql: string, parameters: readonly unknown[] = []): { changes: number | bigint } {
    try { return this.#db.prepare(sql).run(...(parameters as never[])); } catch (error) { throw dbError(error); }
  }

  getSync<T extends Record<string, unknown>>(sql: string, parameters: readonly unknown[] = []): T | undefined {
    try {
      return this.#db.prepare(sql).get(...(parameters as never[])) as T | undefined;
    } catch (error) {
      throw dbError(error);
    }
  }

  allSync<T extends Record<string, unknown>>(sql: string, parameters: readonly unknown[] = []): T[] {
    try {
      return this.#db.prepare(sql).all(...(parameters as never[])) as unknown as T[];
    } catch (error) {
      throw dbError(error);
    }
  }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.#closed) throw new LintWikiError('DB_ERROR', { detailMessage: '本地索引已经关闭，请重新打开工作区。' });
    if (transactionContext.getStore() === this.#transactionOwner) return work();
    const previous = this.#writeQueue;
    let release!: () => void;
    this.#writeQueue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    if (transactionContext.getStore() === this.#transactionOwner) return work();
    try {
      return await work();
    } catch (error) {
      throw dbError(error);
    } finally {
      release();
    }
  }

  async execute(sql: string, parameters: readonly unknown[] = []): Promise<void> {
    await this.exclusive(async () => { this.runSync(sql, parameters); });
  }

  async query<T extends Record<string, unknown>>(
    sql: string,
    parameters: readonly unknown[] = [],
  ): Promise<readonly T[]> {
    try {
      return this.allSync<T>(sql, parameters);
    } catch (error) {
      throw dbError(error);
    }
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
    try {
      this.#db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN');
    } catch (error) {
      this.#transactionDepth -= 1;
      throw dbError(error);
    }
    try {
      const value = root
        ? await transactionContext.run(this.#transactionOwner, work)
        : await work();
      this.#db.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
      return value;
    } catch (error) {
      const originalError = error;
      let committed = false;
      if (!nested) {
        try { committed = this.#db.isTransaction === false; } catch { /* 连接已损坏时走回滚错误 */ }
      }
      // COMMIT 已经成功后返回回调的 reject 也属于这里；此时绝不能 ROLLBACK 外层。
      if (committed) throw dbError(originalError);
      try {
        this.#db.exec(nested ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}` : 'ROLLBACK');
      } catch (rollbackError) {
        throw dbError(rollbackError);
      }
      throw originalError;
    } finally {
      this.#transactionDepth -= 1;
    }
  }

  async write<T>(work: () => Promise<T> | T): Promise<T> {
    return this.exclusive(async () => work());
  }

  closeSync(): void {
    if (!this.#closed) this.#db.close();
    this.#closed = true;
  }

  async close(): Promise<void> {
    if (this.#closePromise) return this.#closePromise;
    this.#closed = true;
    this.#closePromise = this.#writeQueue.then(() => { this.#db.close(); });
    return this.#closePromise;
  }
}
