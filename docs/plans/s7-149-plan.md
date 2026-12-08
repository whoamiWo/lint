# S7.149：重复冲突裁决保持别名终态

## 问题

同一冲突裁决重试后事件 ID 幂等去重，但折叠失败成员时，其显式 reject 被胜方 accept 携带的旧键别名覆盖，导致双方都不再处于终态，已接受内容可能回退。

## 变更

- 已实现：稳定键驳回后，历史键自己的 accept 不再覆盖别名组的稳定终态。
- 已补回归：稳定键驳回后使用旧键接受，胜方不复活且全部别名保持驳回。

## 验证

- 新增回归在修复前实际失败：accepted 含 old。
- `corepack pnpm exec vitest run packages/core/tests/adjudication-s744.test.ts`：13/13。
- `corepack pnpm test`：158 个文件，738 tests。
- `corepack pnpm typecheck`：通过。

## 不做项

- 不改变裁决事件 ID、冲突分组或 defer 语义。
