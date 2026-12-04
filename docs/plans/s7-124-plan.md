# S7.124：SQLite 嵌套事务 savepoint

## 背景

NodeSqliteDatabase.transaction 固定 BEGIN/COMMIT。组合两个原子操作时，内层 BEGIN 直接报 cannot start a transaction within a transaction，破坏事务组合能力。

## 变更

- 跟踪当前连接事务深度，外层仍 BEGIN/COMMIT/ROLLBACK。
- 嵌套事务使用 SAVEPOINT/RELEASE/ROLLBACK TO。
- 内层失败可单独回滚，外层继续提交；成功内层也随外层最终回滚。

## 验证

- 修复前嵌套事务回归报 cannot start a transaction within a transaction。
- 修复后 SQLite 封装 7 测试通过。
- 153 个测试文件、718 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
