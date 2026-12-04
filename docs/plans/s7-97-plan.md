# S7.97：preview 同步拒绝 pageKey 冲突

## 背景

S7.89 已在 repairIndex 和 runLintSuite 拒绝 a.md/a.MD 同 pageKey；buildPlan 仍可能从冲突 Wiki 编译并保存计划，让 preview 与 apply 先于 lint 接触不确定的现有页面。

## 变更

- buildPlan 扫描 Wiki 后立即复用 `assertUniquePageKeys`，任何页面读取或 plan 保存前抛 CONFIG_INVALID。
- 复用模拟大小写敏感扫描的测试，断言 buildPlan 同样拒绝冲突。

## 验证

- 151 个测试文件、692 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
