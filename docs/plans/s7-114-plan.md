# S7.114：单页 lint 问题原子收口

## 背景

runLintSuite 先 syncIssues 再 resolveMissingIssues。前者提交后、后者失败会留下新旧问题混合状态，影响裁决与 UI。

## 变更

- StorePort 增加可选 reconcilePageIssues，保留其他适配器和既有 mock 的旧路径。
- SqliteStore 提取同步 #syncIssues/#resolveMissingIssues，reconcilePageIssues 在同一 BEGIN IMMEDIATE 中执行两者。
- runLintSuite 优先使用原子接口。
- SQLite trigger 模拟收口失败，断言新问题未插入、旧问题仍为 open 且 lastSeenAt 不变。

## 验证

- 修复前原子接口不存在，回归失败；修复后相关 2 文件 17 测试和类型检查通过。
- 152 个测试文件、709 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
