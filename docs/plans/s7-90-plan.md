# S7.90：问题同步事务

## 背景

`syncIssues` 逐条插入或更新问题，每条语句独立自动提交。同步多项问题时，中途失败会留下部分新状态；随后 `resolveMissingIssues` 虽未运行，但接口返回失败与部分索引已变化，重试前 UI/裁决状态不一致。

## 变更

- `packages/storage/src/store.ts`：整批问题同步包入 `BEGIN IMMEDIATE/COMMIT/ROLLBACK`。
- `packages/storage/tests/atomic-s752.test.ts`：已有问题更新后插入新问题失败，验证旧问题的行号、消息和 lastSeenAt 完整保留。

## 验证

- 修复前旧问题已变为 updated / line=2 / lastSeenAt=2；修复后仍为 old / line=1 / lastSeenAt=1。
- 150 个测试文件、683 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
