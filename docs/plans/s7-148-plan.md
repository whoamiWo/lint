# S7.148：独立异步事务串行化

## 问题

SQLite 单连接以连接级深度判断嵌套。两个独立异步事务重叠时，第二个被误判为 SAVEPOINT；它报告成功后仍可能随第一个事务回滚。

## 变更

- `packages/storage/src/db/node-sqlite.ts`：独立事务进入单写队列；通过 `AsyncLocalStorage` 标识真实外层回调，其直接嵌套事务继续使用 SAVEPOINT，队列恢复时也保留该上下文。
- `packages/storage/tests/node-sqlite.test.ts`：覆盖独立事务失败互不影响，以及空闲队列下真实嵌套可单独回滚。

## 验证

修复前独立事务测试失败：`expected [] to deeply equal [{ id: 'second' }]`。

- SQLite、apply 与恢复相关测试通过。
- 全量：**158 files / 737 tests**。
- TypeScript typecheck 通过。
- Web production build 通过。
- 便携包构建、无系统 Node 干净环境、真实写入与路径安全验证通过。

## 不做项

- 不更换 SQLite 驱动，不开放并行写，不改变现有嵌套事务回滚语义。
