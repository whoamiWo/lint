# S7.140：存储写操作加入外层事务

## 背景

多个存储写方法手动执行 `BEGIN IMMEDIATE`。调用方通过 `StorePort.transaction` 组合操作时，SQLite 报 `cannot start a transaction within a transaction`；底层已有的 savepoint 支持无法生效。

## 变更

| 位置 | 变更 |
| --- | --- |
| `packages/storage/src/store.ts` | 六个手写事务的写方法统一接入 `#atomic`；独立调用仍开启事务，已有外层事务时加入外层；`#atomic` 泛型化以保留问题统计返回值 |
| `packages/storage/tests/nested-transaction-s7140.test.ts` | 覆盖事务内页面与 FTS 联合提交，以及外层失败时共同回滚 |

## 验证

- `packages/storage/tests/nested-transaction-s7140.test.ts`：修复前 2 失败，均为 `cannot start a transaction within a transaction`；修复后 2 通过；移除修复并恢复 HEAD 版本后再次 2 失败。
- `corepack pnpm typecheck`：通过。
- `corepack pnpm check`：通过（156 个测试文件、729 个测试）。
- `corepack pnpm test`：通过（156 个测试文件、729 个测试）。
- `corepack pnpm --filter @lintwiki/web build`：通过。
- `node tools/spike-package/build-portable.mjs`：通过。
- `node tools/release/verify-portable.mjs`：通过。
- `git diff --check`：通过。

## 不做项

- 不改变公开接口，不扩大 core 编排事务范围，不修改 SQLite schema。
