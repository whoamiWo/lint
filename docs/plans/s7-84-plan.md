# S7.84：apply 最终收口一致性

## 背景

成功路径先把 journal 标为 completed，再更新 plan 为 applied。第二步失败时，计划仍 planned、doctor 却认为无需恢复；再次 apply 又因页面 hash 改变而 stale，用户无法自动收敛。

## 变更

- `packages/core/src/apply/apply-plan.ts`：先更新计划为 applied，再完成 journal；计划或 journal 收口失败返回 `partialFailure.stage=finalize`、`requiresDoctor=true`，并保留 `failed_recoverable` journal。
- `apps/cli/src/commands/doctor.ts`：安全恢复在重建索引和 Lint 后，将对应仍 planned 的计划收敛为 applied，再标记 recovered。
- `packages/core/tests/apply-partial.test.ts`：注入 `updatePlanStatus` 失败，验证结构化部分失败、计划未误标 applied、journal 仍可恢复。

## 验证

- 修复前直接抛出“模拟计划收口失败”，journal 已 completed；修复后返回 finalize 部分失败和 failed_recoverable。
- apply/doctor 相关 3 文件 17 测试通过；全量验证待执行。
