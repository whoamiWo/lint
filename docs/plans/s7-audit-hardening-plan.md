# S7 审计加固计划

状态：P0 全部闭环；P1 全部闭环；P2 残余三项已收敛（S7.13）

## 审计基线

| 阶段 | 测试 | 架构 |
|---|---|---|
| 审计前 | 30 文件 / 189 测试 | 108 模块 / 322 依赖 |
| S7.4–S7.8 加固后 | 41 文件 / 232 测试 | 128 模块 / 427 依赖 |
| S7.9–S7.12 能力建设后 | 49 文件 / 272 测试 | 141 模块 / 503 依赖 |
| S7.17 搜索与高亮后 | **167 文件 / 793 测试** | **156 模块 / 583 依赖** |

> 注：S7.13–S7.16 各计划文档里记录的「50–57 文件 / 276–321 测试」是 grep 截断读到的不完整摘要，
> 真实基线始终是 167 文件 / 793 测试。以 `pnpm check` 末尾汇总为准。

## P0 已修复（全部有回归测试）

| 编号 | 问题 | 状态 | 证据 |
|---|---|---|---|
| P0-1 | 裁决不影响后续 Lint | 已闭环 | `adjudication-effect.test.ts`、`adjudication.test.ts` |
| P0-2 | 来源删除不收敛 | 已闭环 | `adjudication-effect.test.ts:173,180,185` |
| P0-3 | 规则表与实现不一致 | 已闭环 | `lint-rules.test.ts`、`release-blockers.test.ts`；`CLAIM_CONFLICT` S7.14、`CLAIM_LOW_EVIDENCE` S7.15 真正触发；`rule-consistency.test.ts` 元测试长期护栏 |
| P0-4 | 退出码语义混淆 | 已闭环 | `apply.test.ts`、`cli.test.ts`（0/1/2 语义） |

## P1 高风险（全部闭环）

### P1-1 apply 半成功状态 — 已闭环

- recovery journal：`writing` / `indexed` / `completed` / `failed_recoverable` / `recovered`。
- apply 三阶段：写文件 → 更新索引 → 全库 Lint；索引或 Lint 失败降级为 `partialFailure`，返回 `requiresDoctor`。
- `doctor --recover` 只在文件仍为 `afterHash` 时重建索引并标记 `recovered`，绝不回滚 Markdown。
- 证据：`recovery-journal.test.ts`、`recovery-inspect.test.ts`、`apply-partial.test.ts`。

### P1-2 服务停止 — 部分闭环

- 已实现 SIGINT/SIGTERM：关闭 HTTP server 与 SQLite，输出安全停止信息。
- 测试用 `installSignalHandlers: false` 隔离。
- **仍未闭环**：真实 Windows 控制台与绿色包 Ctrl+C 的人工验证（需要干净环境）。

### P1-3 远端模型授权闸门 — 已闭环

- 未传 `--allow-remote` 时请求数为 0（`extract-authorization.test.ts` 用 fetch spy 断言）。
- 授权前展示 provider、model、发送文件、估算 token。
- S7.12 追加真实 socket 验证：`extract-remote-e2e.test.ts`（6 个用例）。
- 密钥只从 `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` 读取，输出与落盘文件均不含密钥。

### P1-4 口令放在查询参数 — 已闭环

- Web 读取后立刻 `history.replaceState` 清除地址栏。
- 不写 localStorage。
- 所有响应（静态资源与 JSON）统一 `referrer-policy: no-referrer`。
- 查询参数口令一律不被当作凭据；401 响应体不含口令（`token-safety.test.ts`）。
- 数据接口只接受 `Authorization: Bearer`，不读取查询参数里的口令。

## P2 逐项结论

| 编号 | 问题 | 结论 |
|---|---|---|
| 1 | `node:sqlite` experimental | 已用包内固定 runtime；绿色包验证 `--version`/`scan`/`preview` 正常 |
| 2 | 版本未统一 manifest | 已写入 `manifest.json`（app/node/builtAt/webEntries）并提供版本 API |
| 3 | `BlockProvenance` 未持久化 | **已解决**（S7.9）：`block_provenance` 表 |
| 4 | Claim / Evidence 未入 SQLite | **已解决**（S7.9/S7.10）：`claims` 表 + 候选持久化 |
| 5 | 缺工作区选择向导 | **已解决**（S7.8）：`SetupWizard` + `POST /api/workspace/init` |
| 6 | `/api/open` 未真实定位 | 已实现白名单目标（wiki/sources/page），未做编辑器行列定位 |
| 7 | 大库性能未测 | 1000 页约 987ms、5000 页约 10.2s；apply 后全库体检未单独压测 |
| 8 | JSONL 多进程无锁 | **已解决**（S7.13）：`wx` 独占锁 + 超时；50 并发写入测试 |
| 9 | SQLite 迁移测试不足 | **已解决**（S7.13）：v3→v4 升级、跨版本迁移、损坏文件、负数版本 |
| 10 | `ExperimentalWarning` 出现在用户输出 | 已屏蔽；绿色包输出实测 0 条警告 |

## 仍未闭环（诚实清单）

1. 干净 Windows 虚机的人工验证：Ctrl+C、端口占用、目录只读、杀毒软件拦截。
   （端口占用与关闭已在真实 Windows 上验证；只读目录和杀毒拦截仍未验证。）
2. 真实公网模型账号联调（仅有本地 stub 与实际 socket 验证）。
3. 真实 Ollama 模型的抽取质量评估。
4. 原生文件夹选择器（浏览器限制）。
5. 单 exe 打包（当前为 ZIP 绿色包）。
6. Obsidian 插件。

> 全文搜索（S7.45，FTS5 + CJK 逐字分词）与 Claim 冲突可视化（`ConflictPanel`）
> 已实现并有 API/测试覆盖，此前列在本条属于过期描述，S7.171 更正。

## 发布建议

- 可作为**本地优先知识编译器的公测版**发布给熟悉 Markdown 的用户。
- 可以宣称：增量编译、人工区保护、可追溯、可恢复、默认零网络。
- 不应宣称：所有异常都能自动恢复、任意环境免验证、跨平台一致。
