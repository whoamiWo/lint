# S7.50 审计：CLI 参数边界与区块索引收敛

## 背景

继续审查 CLI 的静默容错和 repairIndex 的删除语义。两个只读 reviewer 的报告经真实测试确认后采纳。

## 修复表

| 缺陷 | 修复 | 回归测试 |
| --- | --- | --- |
| `claims`/`conflicts` 未知子命令及多余参数回退为 `list`，拼写错误仍成功退出 | 仅允许声明的子命令，默认无参数才为 list；未知或多余参数退出 2 | `apps/cli/tests/subcommands-s750.test.ts` |
| `doctor --recover --mark-completed` 优先标记完成，绕过安全检查 | 两个互斥操作同时指定立即退出 2，在读取工作区配置前完成参数校验 | `apps/cli/tests/doctor-options-s750.test.ts` |
| `repairIndex` 只更新扫描到的区块，页面删除 entries 后旧 blocks/provenance/claims 残留 | `StorePort.reconcileBlocks?` 定义区块集合收敛；SQLite 按缺失区块清理派生行；repairIndex 每页调用 | `packages/core/tests/repair-stale-block-s750.test.ts` |

## 失败测试与反向验证

修复前：4 个子命令测试和 1 个索引测试均失败；互斥 doctor 测试初版因先读配置而未到参数分支，调整校验顺序后通过，并确认其意图是参数错误优先于环境错误。

临时 stash 五个实现文件、保留测试：**3 文件、6 测试失败**；恢复后通过。

## 验证

- `corepack pnpm typecheck`：通过。
- `corepack pnpm check`：依赖边界、覆盖映射、**131 文件/635 测试**全绿。
- `corepack pnpm --filter @lintwiki/web build`：47 modules，构建通过。
- `node tools/spike-package/build-portable.mjs`：自检通过。
- `node tools/release/verify-portable.mjs`：真实入口、无系统 Node、apply/search、幂等、删索引重建和穿越拒绝全部通过。

## 不做项

- frontmatter 行尾注释需要 YAML 引号、转义和 `#` 的完整语义，未在缺少兼容测试的情况下扩大解析器行为。
- 可选 `reconcileBlocks` 保持轻量 StorePort 测试替身兼容；SQLite 生产实现执行完整收敛。
- 未新增依赖，未改 claimKey/裁决指纹；`opencode.exe` 不提交。
