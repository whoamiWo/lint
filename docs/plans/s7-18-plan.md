# S7.18 计划：发布一致性与索引重建

状态：已完成

## 背景

S7.17 完成后做发布前核查，发现三类「代码与文档/承诺不一致」的真实问题：

1. `/api/status` 返回的 `schema` 硬编码为 `3`，实际 `SCHEMA_VERSION` 已是 `6`；
2. 发布文档还把 schema 说成 v4，`tools/spike-package/RESULT.md` 仍写「静态 UI 未接入」；
3. `docs/recovery.md` 承诺「删掉 `index.sqlite` 后 preview → apply 即可重建」，但 apply 在页面无变更时不写文件，FTS 索引没有任何重建入口，导致**恢复后搜索是空的**。

第 3 条是功能缺陷，其余是信息误导。

## 目标

- 状态接口报告的版本与真实值一致，且只有一个来源；
- 发布文档与产物行为一致；
- 删除索引后按恢复手册操作，页面列表与搜索都能恢复；
- 打包产物不残留运行期数据，并能被独立验证。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/server/src/routes.ts` | `schema` 改为读取 `SCHEMA_VERSION` |
| `apps/server/tests/workspace-api.test.ts` | 断言改用 `SCHEMA_VERSION`，不再写死 |
| `packages/core/src/apply/apply-plan.ts` | 索引阶段先用磁盘补齐派生索引，再更新计划内页面 |
| `packages/core/src/recovery/repair-index.ts` | 补齐时保留已有 `provenance` / `claims`，不降级为 `recovered-index` |
| `packages/core/tests/search.test.ts` | 新增「删库后仅靠 preview + apply 恢复搜索」回归测试 |
| `tools/spike-package/self-check.mjs` | 自检改用临时工作区，发布包不再残留 `LintWiki-Workspace/` |
| `tools/release/verify-portable.mjs` | 新增干净环境验证脚本 |
| `package.json` | 新增 `build:portable`、`verify:portable` |
| `docs/release/windows.md` | 修正 schema 迁移说明、搜索说明、补发布前验证 |
| `tools/spike-package/RESULT.md` | 更新为当前实际能力 |

## 关键决策

`repairIndex` 原本会把所有区块的 provenance 覆盖为 `recovered-index`。如果 apply 直接复用它，会把刚生成的 provider 信息冲掉。因此改为：已有 provenance/claims 的区块不覆盖，只补缺失项。

同时没有选择「启动时自动 repair」：那会让每次启动都全量扫描 Markdown，且与「索引可丢弃、按需重建」的设计不符。

## 验收标准

1. `/api/status` 的 `schema` 等于 `app/api` 的真实版本；
2. 删除 `index.sqlite` 后执行 preview + apply，`pages` 与 FTS 均恢复；
3. 二次 preview 仍为全 `noop`（幂等）；
4. 已存在的 provenance/claims 不被恢复流程降级；
5. 发布包内不含 `LintWiki-Workspace/`；
6. `verify:portable` 在临时目录、空 PATH 下全部通过；
7. `pnpm check` 全绿。

## 实际结果

- `schema` 版本修正为读取真实常量（当前 6）。
- 新增回归测试，并已确认「移除修复后该测试失败」，测试不是空转。
- `repairIndex` 保留已有 provenance/claims，重复调用不再降级来源信息。
- 绿色包自检改用临时目录；产物从 7 项降为 6 项，不再夹带 `index.sqlite`。
- 新增 `tools/release/verify-portable.mjs`：复制发布包到临时目录，用绝对路径 `node.exe` + 仅含 `System32` 的 PATH 跑完整用户路径；检查 bundle 不含仓库绝对路径。
- 真实验证结果：

```text
bundle 无仓库路径: 通过
--version（无系统 Node）: 0.2.0
serve --self-check: 通过
preview: cache / 16 tokens
apply: 已生成页面
search 中文: 1 条
issues: 0 条
二次 preview 幂等: 通过
删索引后重建: 通过
```

- `pnpm check`：156 模块 / 586 依赖，0 违规；57 文件 / 322 测试全绿。

## 本阶段不做

- 不做首启目录选择向导；
- 不做单 exe 打包；
- 不在每次启动时自动全量重建索引。
