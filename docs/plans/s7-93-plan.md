# S7.93：写入前复核来源快照

## 背景

阶段 0 校验 inputsHash 后，阶段 A 直接使用计划中的 nextPageText 写文件。来源或裁决可在两次操作之间变化，旧计划仍被标记 applied，生成内容与完成时来源不一致。

## 变更

- `packages/core/src/apply/apply-plan.ts`：完成页面漂移校验后、创建 journal 和写入文件之前，再次扫描来源并计算含裁决的 inputsHash；不一致时置 stale、抛 PLAN_STALE，保证零 Wiki 写入。
- `packages/core/tests/apply.test.ts`：在计划原子抢占后修改来源，模拟通过首轮校验后的漂移，断言 PLAN_STALE 且 Wiki 无文件。

## 验证

- 修复前漂移后 apply 成功并写 topics/cache.md；修复后拒绝且零写入。
- 150 个测试文件、686 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
