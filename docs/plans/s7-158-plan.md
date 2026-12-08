# S7.158：claims 与 provenance 原子提交

## 问题

persistNormalizedClaims 先提交来源 claims 的替换，再独立写 provenance。后者失败时新 claims 永久落库、旧 claims 消失，而来源追踪仍为旧值。

## 变更

- 已实现：整个持久化操作复用 store.transaction，真实 SQLite 的嵌套 atomic 不再提前提交。
- 已补回归：provenance 注入失败后，旧 claims 和旧 provenance 均完整保留。

## 验证

- 定向 claims/嵌套事务 6 tests；typecheck 通过。

## 不做项

- 不要求轻量 StorePort 测试替身实现事务；无事务能力时保留旧行为。
