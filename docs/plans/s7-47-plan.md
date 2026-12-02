# S7.47 审计：计划路径边界、裁决历史与旧索引升级

## 背景

继续执行 `.pi/prompts/audit.md`，审查 `apply → preview → storage` 的端到端边界。采纳有真实复现路径的缺陷，不把尚无用户可见结果的推测纳入修复。

## 修复表

| 缺陷 | 修复 | 回归测试 |
| --- | --- | --- |
| `packages/core/src/apply/apply-plan.ts` 信任持久化计划中的 `pagePath`，`../` 或 Wiki 内 junction 可写出边界 | `safePagePath` 强制 `pagePath === pageKey + '.md'`，并在读取与写入都调用 `isRealPathWithin`；失败为 `PLAN_STALE`，零写入 | `packages/core/tests/plan-boundary-s747.test.ts` |
| `packages/core/src/plan/build-plan.ts` 捕获裁决日志所有错误，预览退化为空历史，下一次 apply 会丢失已接受条目 | 仅 ENOENT 表示无历史；其他错误为 `DB_ERROR` 并给出可操作诊断 | 同上 |
| 合法但不支持的自定义区块抛裸 `Error`，API 映射为 500 | 与 slice 一致抛 `CONFIG_INVALID`，说明支持的区块 | 同上 |
| `packages/storage/src/store.ts` 旧库升级 v6 只建空 FTS，已有页面在修复索引前不可搜 | v6 迁移事务内为已有页面回填页面标识；正文由既有 `repairIndex/indexPageText` 从 Markdown 真源补齐 | `packages/storage/tests/fts-migration-s747.test.ts` |

## 边界决策

FTS 存储层没有文件系统访问权，迁移不会为了正文去读取 Wiki。迁移先恢复已有 pageKey 的召回能力；完整正文仍由标准恢复索引链路补齐，避免 storage 依赖 core 的文件扫描逻辑。

## 验证与反向验证

- 三个计划边界测试在修复前分别暴露路径写入、裁决吞错和裸错误；修复后通过。
- 临时 stash 三个实现文件、保留新测试：**2 文件、3 测试失败**；恢复后通过。
- `corepack pnpm typecheck`：通过。
- `corepack pnpm check`：依赖边界、覆盖映射、**125 文件/624 测试**全绿。
- `corepack pnpm --filter @lintwiki/web build`：Vite 47 modules 通过。
- `node tools/spike-package/build-portable.mjs`：绿色包自检通过。
- `node tools/release/verify-portable.mjs`：真实 cmd、无系统 Node、apply/search、二次幂等、删索引重建、编码穿越拒绝全部通过。

## 不做项

- 并发 apply 的原子占用需要新增状态语义与失败释放协议，本轮没有用进程内锁伪装跨进程互斥；现有计划状态机不在无设计的情况下改变。
- API 成本确认涉及新增明确确认字段及 UI 交互，不在本轮暗中改变 `confirm` 的既有含义。
- 两个超时 reviewer 的初步线索分别已覆盖：core 无额外结论；Web/storage 的 FTS 升级问题已复现并修复。
- 未新增依赖，未改 claimKey 与 Lint 指纹；`opencode.exe` 不提交。
