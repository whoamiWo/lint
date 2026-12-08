# S7.144：驳回候选的证据告警收敛

## 背景

低证据候选的规则只识别 accepted 裁决；rejected 候选不再参与冲突却仍触发 `CLAIM_LOW_EVIDENCE`，用户无法通过驳回结束这条待办。

## 变更

- `packages/core/src/lint/run-suite.ts`：低证据检查同时排除 accepted 与 rejected。
- `packages/core/tests/rule-consistency.test.ts`：驳回后已有告警自动 resolved。

## 验证

- 修复前及移除修复后：新增回归报 `expected 'open' to be 'resolved'`。
- 相关 2 文件、15 测试通过；全量 158 文件、733 测试通过。
- `corepack pnpm typecheck`、Web 构建、便携包构建与干净环境验证通过。

## 不做项

- 不修改 claimKey、裁决事件结构、候选置信度阈值或其他规则。
