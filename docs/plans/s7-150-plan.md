# S7.150：进行中恢复不可抢占

## 问题

`writing/indexed` journal 表示运行可能仍在写页面或索引；只要文件暂时等于旧版本，inspect 就返回 `not_applied`，恢复接口会清理正在使用的临时文件，并把 applying 计划释放回 planned。

## 变更

- 已实现：进行中 journal 报告 failed_unsafe，并明确不得自动恢复；仅 failed_recoverable 可自动处理。
- 已补回归：writing/indexed 均不进入可恢复状态；旧目录测试改用真实 failed_recoverable。

## 验证

- 两项新回归修复前均失败：expected 'not_applied' to be 'failed_unsafe'。
- 定向恢复/API/doctor：23 tests；全量 158 个文件，740 tests。
- `corepack pnpm typecheck`：通过。

## 不做项

- 不改变 failed_recoverable 的索引修复与计划状态恢复。
