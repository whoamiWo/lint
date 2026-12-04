# S7.94：恢复判定 create-only 写入前中断

## 背景

apply 为新建页面写入 `{ beforeHash: null, afterHash }`。在原子 rename 之前中断时目标文件本来就不存在，inspectRecovery 却统一归为 missing / failed_unsafe，使安全可恢复操作被阻断。

## 变更

- `packages/core/src/recovery/inspect.ts`：`beforeHash === null && currentHash === null` 对应 before / await-preview；只有已有页面丢失仍属 missing 阻断。
- 回归断言 create-only 中断为 not_applied 且无 blocker；原文件缺失测试改为 beforeHash=H_OLD，保持真实写入后丢失的保护。
- 补充裁决别名回归（既有行为）：旧键 accept 后新键 reject 覆盖旧别名，避免回归。

## 验证

- 修复前 create-only 为 failed_unsafe；修复后相关恢复测试全绿。
- 150 个测试文件、689 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
