# S7.86：区块清理事务

## 背景

`reconcileBlocks` 对每个废弃区块依次删除 block、provenance、claims，无事务。claims 删除失败时区块本体已删除，关联结论仍存在，形成幽灵索引。

## 变更

- `packages/storage/src/store.ts`：整页区块清理使用一个 `BEGIN IMMEDIATE` 事务，失败回滚全部变更。
- `packages/storage/tests/atomic-s752.test.ts`：trigger 在 claims 删除时失败，断言 block 和 claim 均保留。

## 验证

- 修复前 claims 删除失败后 block 已消失；修复后全部回滚。
- 存储原子性测试 5/5 通过；全量验证待执行。
