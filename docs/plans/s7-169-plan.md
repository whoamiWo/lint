# S7.169：独立原子写入不借用恢复事务

## 问题

#atomic 用连接级 inTransaction 判断嵌套。恢复事务等待 I/O 时，独立写入成功返回却会在恢复回滚时被删除。

## 变更

- 已实现：#atomic 始终经 transaction；真实嵌套由 AsyncLocalStorage 复用，独立写入排队。
- 已补回归：外层事务等待、独立页面/FTS 写入、外层失败后数据仍在。

## 验证

- 修复前红测：独立 upsertPage/indexPageText 被外层回滚。
- 修复后3 tests与typecheck通过。

## 不做项

- 不引入全局超时或跨实例锁。
