# S7.48 审计：Lint 套件的裁决历史读取边界

## 背景

继续审计裁决历史在预览、API、CLI 与 Lint 四条读取链路中的语义一致性。三个限时 reviewer 均超时且无最终输出，因此由主上下文逐条复核真实代码并复现，未将超时视为无问题。

## 缺陷与修复

| 缺陷 | 影响 | 修复 | 测试 |
| --- | --- | --- | --- |
| `packages/core/src/lint/run-suite.ts:48` 捕获裁决日志读取和解析的所有错误并返回空数组 | 权限、EISDIR、损坏输入被当成“无裁决”；驳回抑制与冲突筛选可能改变，问题列表出现假变化 | 仅 ENOENT 返回空历史；其余读取失败统一为 `DB_ERROR`，附中文操作提示，交给 CLI/server 的现有错误边界 | `packages/core/tests/lint-adjudication-io-s748.test.ts` |

没有改动裁决指纹、claimKey、页面内容或 Lint 规则。

## 失败测试与反向验证

修复前，将 `.lintwiki/adjudications.jsonl` 建为目录，`runLintSuite` 错误地成功返回；测试期望 `DB_ERROR`，实测失败。

修复后，新测试与既有 `lint-suite-s743.test.ts` 共 10 项通过。临时 stash `run-suite.ts`、保留测试后，新测试重新失败；恢复修复后通过，确认测试覆盖真实分支。

## 验证

- `corepack pnpm typecheck`：通过。
- `corepack pnpm check`：依赖边界、覆盖映射、**126 文件/625 测试**通过。
- `corepack pnpm --filter @lintwiki/web build`：47 modules，构建通过。
- `node tools/spike-package/build-portable.mjs`：自检通过。
- `node tools/release/verify-portable.mjs`：真实入口、无系统 Node、apply/search、幂等、删索引重建和穿越拒绝全部通过。

## 不做项

- 不扩大为 JSONL 解析策略变更；本阶段只修复 IO 错误被静默吞掉的问题。
- 不修改并发 apply 或成本确认的产品协议。
- 不安装依赖，不引入 DOM 测试；未跟踪 `opencode.exe` 不提交。
