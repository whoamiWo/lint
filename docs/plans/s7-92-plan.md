# S7.92：原子抢占计划应用

## 背景

runApplyPlan 读取 planned 后直到写入、索引和 lint 完成才设置 applied。两个请求或 Web/CLI 同时应用同一计划时都可进入写文件阶段；SQLite 状态更新没有 CAS 条件，无法防止重复执行。

## 变更

- `StorePort` 新增 `claimPlan(id)`，计划状态增加 applying。
- SQLite 使用 `UPDATE ... SET status='applying' WHERE id=? AND status='planned'`，受影响行数为 1 才获得执行权。
- apply 在任何文件写入前抢占；applying 与 applied 均拒绝重复请求，避免并发重复写和重复 run/journal。
- 恢复时 applying 与 planned 一样依据已写入 Markdown 收口为 applied，避免计划永久占用。
- `packages/core/tests/apply.test.ts`：同一 SqliteStore 并发两次 apply，断言恰好一次成功，另一次 PLAN_ALREADY_APPLIED，最终 applied。

## 验证

- 并发回归及 apply 测试 9/9 通过；类型检查通过。
- 150 个测试文件、685 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
