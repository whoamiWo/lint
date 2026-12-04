# S7.79：问题状态与严重度校验

## 背景

`asIssue` 把未知状态静默改成 `open`、未知严重度改成 `info`。损坏的 muted/resolved 记录可能重新作为待处理问题出现，过滤列表与原始 SQL 状态也不一致，掩盖索引损坏。

## 变更

- `packages/storage/src/store.ts`：只接受 `open/muted/resolved` 和 `error/warning/info`；其他值抛出含 issueId 和原值的 `DB_ERROR`，不再提供默认业务状态。
- `packages/storage/tests/issue-state-s779.test.ts`：经公开接口创建问题，再篡改 SQLite，验证 `getIssue` 拒绝非法状态/严重度。

## 验证

- 修复前非法记录返回 `status: open, severity: info`；修复后明确抛出 `DB_ERROR`。
- 问题记录相关测试 2/2 通过；typecheck、依赖边界、测试可达性、148 文件/666 测试、Web build、build-portable、verify-portable 全绿。
