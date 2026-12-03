# S7.55：损坏计划状态诊断

## 修复

`SqliteStore` 读取计划时只接受 `planned`、`stale`、`applied`。此前其他值被静默转换成 `planned`，损坏数据库中的计划可能进入 apply；现在统一抛出 `DB_ERROR`。

## 验证

- 新测试直接写入非法状态：修复前返回 planned，修复后 DB_ERROR。
- typecheck、136 文件/643 测试、Web build、build-portable、verify-portable 全绿。

## 未采纳项

apply 全库跨页事务涉及现有 recovery 设计，不能简单用 SQL 事务回滚已经写入的文件。本轮未以局部改动冒充完整修复。
