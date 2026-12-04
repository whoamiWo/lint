# S7.80：结论置信度校验

## 背景

`asClaim` 只执行 `Number(...)`，损坏 TEXT 会变成 `NaN`，负数或大于 1 也原样返回。`claim.confidence === null || claim.confidence < 0.5` 对 NaN 均为 false，损坏结论反而绕过 `CLAIM_LOW_EVIDENCE`。

## 变更

- `packages/storage/src/store.ts`：非空 confidence 必须是 `[0,1]` 内有限数，否则返回含 claimKey 和原值的 `DB_ERROR`。
- `packages/storage/tests/claim-confidence-s780.test.ts`：篡改 SQLite，覆盖非数字、负数、大于 1。

## 验证

- 修复前分别返回 `NaN/-0.1/1.1`；修复后三种损坏均明确拒绝。
- 置信度与规则相关测试 8/8 通过；typecheck、依赖边界、测试可达性、149 文件/669 测试、Web build、build-portable、verify-portable 全绿。
