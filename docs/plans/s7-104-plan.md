# S7.104：零写入恢复释放计划而非标记已应用

## 背景

create-only 在 rename 前中断时报告 not_applied，但 Web/CLI 恢复门禁只接受 recoverable，即使放行也会无条件把计划设成 applied，导致未生成的计划无法应用。

## 变更

- Web/CLI recover 接受 not_applied 与 recoverable。
- not_applied 把 applying/planned 恢复为 planned；已实际写入的 recoverable 仍为 applied。
- 真实 buildPlan + claimPlan + create-only journal 回归，断言恢复 200 且计划 planned。

## 验证

- 修复前恢复 409；修复后计划可重试。
- 151 个测试文件、699 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
