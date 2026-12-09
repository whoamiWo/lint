# S7.152：损坏恢复日志拒绝伪造对象

## 问题

loadJournal 把语法正确的 JSON 直接断言为 RecoveryJournal，缺 files 或 runId 不匹配的对象会进入业务逻辑，导致普通 TypeError 或把其他运行误认为当前运行。

## 变更

- 已实现：复用 readJournal 的严格结构校验，损坏日志统一 DB_ERROR，不存在仍 undefined。
- 已补回归：runId 不匹配与缺文件清单的 JSON 被拒绝。

## 验证

- 两项红测修复前均 resolved 而非拒绝。
- 全量 158 个文件，743 tests；typecheck 通过。

## 不做项

- 不修改损坏文件，不自动猜测原始状态。
