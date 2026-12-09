# S7.166：Server 恢复终态支持幂等收口

## 问题

恢复在 repair/lint 阶段失败会留下 completed journal 和 applying 计划；重试被 journal 终态挡住，计划无法收口。

## 变更

- 已实现：completed 且存在未收口计划时允许重试索引、Lint 和计划状态更新。
- 已补回归：completed journal 与 applying 计划的恢复重试成功且计划 applied。

## 验证

- 修复前红测：expected 409 to be 200。
- 定向 4 tests 与 typecheck 通过。

## 不做项

- 不允许恢复真正的已完成健康状态之外的其他终态。
