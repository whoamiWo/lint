# S7.46 审计：配置与裁决故障、代码围栏、应用提示

## 背景

S7.45 后继续审查实际运行链路，由三个只读 reviewer 分别检查 core、CLI/server/storage 和 Web/API。只采纳已复现的缺陷；不把容错设计或已有防护重复计入。

## 变更表

| 区域 | 缺陷与根因 | 修复 | 回归测试 |
| --- | --- | --- | --- |
| `apps/server/src/workspace.ts` | 用户可编辑的 `config.json` 损坏时，裸 `JSON.parse` 异常越过配置错误契约，Web/CLI 无法给出可操作诊断 | 读取与 JSON/schema 错误统一映射 `CONFIG_INVALID`，保留 cause；启动和 reload 共用 | `apps/server/tests/workspace-json-s746.test.ts` |
| `apps/server/src/routes.ts` | 裁决日志任意读取失败都返回空数组，已驳回/接受历史在 UI 中消失 | 只有 `ENOENT` 返回空历史；EISDIR/权限/IO 错误映射 `DB_ERROR`，不改写历史 | `apps/server/tests/adjudication-read-s746.test.ts` |
| `apps/cli/src/commands/claims.ts` | CLI 同样吞掉裁决日志 IO 错误，可能以 0 退出并展示错误的“无裁决”状态 | 与 server 相同，仅允许不存在；其他错误进入现有退出码 2 诊断边界 | `apps/cli/tests/adjudication-read-s746.test.ts` |
| `packages/core/src/synth/local-deterministic.ts` | 只比较围栏字符，四反引号会被内部三反引号提前关闭，把代码示例当成真实要点 | 记录开启长度；关闭围栏需同字符、长度不短于开启且不带 info string | `packages/core/tests/fence-length-s746.test.ts` |
| `apps/web/src/App.tsx`、`apps/web/src/overview.ts` | apply 先设置部分失败提示，随后 refresh 又无条件覆盖；用户看不到索引/Lint 未完成 | 纯函数 `overviewNotice` 合并操作结果与区块加载失败；refresh 接收需保留的操作提示 | `apps/web/tests/overview-notice-s746.test.ts` |

## 失败测试与反向验证

修复前实测：

- 损坏配置抛出 `SyntaxError`，不是 `CONFIG_INVALID`。
- 裁决路径为目录时，server 返回 HTTP 200、CLI 返回 0。
- 四反引号示例中“仍是示例”被抽取；五波浪线中的四波浪线提前关闭。
- `overviewNotice` 尚不存在，3 个提示合并测试失败。

修复后相关 5 文件/9 测试通过。随后将六个实现文件临时 stash、保留测试，结果为 **5 文件失败、8 测试失败**；恢复实现后全绿，确认测试不是空转。

## 验证

1. `corepack pnpm typecheck`：通过。
2. `corepack pnpm check`：依赖边界、覆盖映射、**123 文件/620 测试**通过。
3. `corepack pnpm --filter @lintwiki/web build`：Vite 47 modules，构建通过。
4. `node tools/spike-package/build-portable.mjs`：绿色包自检通过，版本/初始化/SQLite/preview/Web 均正常。
5. `node tools/release/verify-portable.mjs`：真实 `LintWiki.cmd`、无系统 Node、apply/search/issues、二次 preview 幂等、删索引重建、编码 `..` 拒绝全部通过。

## 不做项与核查记录

- 调查了 recovery 对 wiki 内目录链接的清理：`readdir({withFileTypes:true})` 的链接不是 directory，且 `stat().isFile()` 阻止删除目录；实测工作区外临时文件保留，因此不修、不纳入缺陷数。
- 已接受条目的来源编码在 S7.45 已统一 `encodeCodeSpan`，本阶段不重复修改。
- 单行损坏 JSONL 仍按既有设计跳过；本阶段修的是“整份日志不可读却当成空历史”。
- 未新增依赖，未改 claimKey/Lint 指纹，未加入 DOM 测试。
- 未跟踪的 `opencode.exe` 不属于项目交付，不提交。
