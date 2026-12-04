# S7.85：页面删除事务

## 背景

`deletePage` 依次删除 blocks、provenance、claims、FTS 和 page，每条独立自动提交。claims 删除失败时，blocks/provenance 已永久丢失而页面仍存在，形成半删除索引。

## 变更

- `packages/storage/src/store.ts`：页面及派生数据删除包入 `BEGIN IMMEDIATE/COMMIT/ROLLBACK`。
- `packages/storage/tests/atomic-s752.test.ts`：通过 SQLite trigger 在 claims 删除时故障，验证页面、区块和结论保持调用前状态。

## 验证

- 修复前调用抛错但区块已删除；修复后完整回滚。
- 存储原子性测试 4/4 通过；全量验证待执行。
