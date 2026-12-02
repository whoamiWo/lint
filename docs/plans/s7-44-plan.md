# S7.44 审计计划：模型成本链、裁决一致性、存储守卫

## 背景

S7.42/S7.43 把 plan/apply/recovery/slice/render、Lint 引擎、Web 状态机、CLI 参数解析与工具链
都过了一遍。剩下三块没被深度审查：

1. **模型适配层与成本链** —— `packages/llm`（http / remote-base / fallback / cache）与
   `packages/core/src/plan/cost.ts`。用户看到的「预估成本」和落库的「实际成本」是两套代码。
2. **裁决与冲突一致性** —— claimKey 的构成、adjudications.jsonl 的追加、冲突键的两套算法、
   API/CLI 两端对同一动作的终态。
3. **存储与路径守卫** —— schema 迁移、FTS 查询、pageKey 碰撞、路径校验。

方法同前几轮：三个只读 reviewer 并行专攻一块（自带实测探针），我负责核实、写失败测试、
修复、跑完整验证链。**证据先行**：每条缺陷都要能在本机复现，先有红测再动代码。

## 缺陷与修复

### 高危

**H1 成本计价错误（低估 20–80 倍）**
`remote-base.ts` 用 `pricePerMillionInputTokens ?? (provider === 'anthropic' ? 0.8 : 0.15)` 算成本：
Ollama 被当成 0.15 美元/百万（应为 0），所有 OpenAI/Anthropic 模型共用一个价，输出 token 完全不计。
实测 gpt-4o 1M 输入 + 1M 输出记账 0.15 美元（官方 12.5），claude-sonnet 记账 0.80（官方 18）。
修法：把单价表移到 `packages/core/src/ports/llm.ts`（适配层只允许依赖 ports/claims/synth），
按 `(provider, model前缀)` 建双价表，`pricingFor()` 取最长前缀命中；`plan/cost.ts` 与
`remote-base.ts` 共用同一张表，plan 阶段仍只按输入价估下限。

**H2 不可重试错误被静默降级**
`fallback.ts` catch 一切：密钥错误（401）、模型名错（404）也回退本地，用户看到「已回退」却不知道
自己的配置从未生效。修法：`ProviderHttpError` 的 4xx 直接抛出（配置问题），5xx/超时才降级；
两条链路都失败时保留原始错误（`cause`）；CLI 把 4xx 报成「请检查密钥、模型名与服务配置」。

**H3 claimKey 绑行号导致裁决漂移后复活**
`evidenceKey` 含 `startLine-endLine`。在来源顶部插一行，同一结论换 key，已驳回的结论重新变成
候选、已接受的条目丢失。修法：新键去行号（`sha256(subject\0predicate\0object\0sourcePath)`），
`legacyEvidenceKey` 保留旧公式，`claimKeyCandidates` 同时给出新旧键——旧裁决仍然认；
落库前按来源收敛（`deleteClaimsBySource`），不再无限追加。

**H4 裁决日志残行吞掉整行**
`appendAdjudicationToFile` 直接 append 不管文件末尾有没有换行。崩溃留下的半截行会和新事件粘成
一行，解析时两条一起被丢弃（`parseAdjudications` 静默跳过坏行）。修法：持锁时检查末字节，
非 `\n` 先补一个。

**H5 路径守卫不做 realpath**
`isWithinPath` 只做词法 resolve：`wiki/` 里存在指向工作区外的符号链接时照样放行
（`readPage`、`recovery/inspect`、`slice/apply` 写入都在用它）。修法：新增
`isRealPathWithin`（向上找最近存在祖先做 realpath），读/写边界统一改用它。

**H6 /api/claims 与 CLI claims 混入页面条目**
`listAllClaims()` 不过滤 `blockKey`，entries 行出现在候选面板；对 entries 行点「确认」写进一条
永远不生效的裁决。修法：两端都只看 `blockKey === 'claims'`；对 entries 行的 accept 请求返回
`NOT_FOUND`，不写事件。

**H7 directory 策略 pageKey 碰撞静默合并**
`A.md`/`a.md`、`..md`/`!!!.md`、第 81 字符才不同的长文件名都会归并成同一 key，两个文件的内容被
合并进一页，用户完全不知道。修法：`build-plan` 在 directory 策略下发现同 key 多来源时给出
warning（frontmatter/explicit 是显式意图，不告警）。

**H8 迁移失败抛裸 SQLite 错误**
`meta` 表缺 `schema_version` 行（或迁移撞列）时抛 `ERR_SQLITE_ERROR`，违反错误码契约，
用户看到英文堆栈。修法：迁移 catch 统一包成 `DB_ERROR`，文案提示「删除 .lintwiki/index.sqlite
后重跑（只重建索引，不动 Markdown）」。

### 中危

- **M1 响应体读取阶段超时泄漏裸 AbortError**：`await response.text()` 在内层 try 之外。
  改为流式 `readBodyBounded` + `readWithAbort`（abort 事件与 `reader.read()` 竞速），超时统一
  `ProviderHttpError(0, '模型请求超时。')`。
- **M2 maxResponseBytes 读完才判定**：改为 `getReader()` 累计，超限立即 `cancel()` + `abort()`，
  峰值内存与响应体大小无关。
- **M3 降级结果写进主 provider 缓存**：一次 5xx 会把本地结果永久写进主键，主模型恢复后仍然命中。
  改为 `fallbackFrom` 有值时跳过 `cache.set`。
- **M4 两套冲突键算法**：`conflict.ts`（无 pageKey）与 `conflicts-db.ts`（含 pageKey）并存，
  `extract --json` 出来的 key 交给 `claims conflicts resolve` 恒「找不到」。统一走 `conflictKeyOf`。
- **M5 冲突裁决两端终态分叉**：CLI 只写日志、server 还关问题。抽 `applyConflictDecision`
  （成员 accept/reject + 问题级事件 + 状态收口），CLI/server 共用；`--note` 两端都支持。
- **M6 裁决面板默认 `defer` 且状态复用**：不看就保存会写一条永不生效的事件，换问题时把 A 的
  备注带到 B。改为草稿初值 `null`、未选择不能提交、面板按 issue id 加 `key` 重置。
- **M7 静态分支细节**：HEAD 请求落到鉴权分支返回 401；`/assets/missing.js` 走了 SPA 回退返回
  200 HTML（白屏难查）。改为 GET/HEAD 同走静态分支、带扩展名的缺失资源直接 404。

### 低危

- 迁移/裁决/成本相关的既有测试按新契约更新（旧的断言编码了缺陷本身）。
- `Confirmed` 事件与新键并存时的快照哈希：issue 级快照早已去掉行号（S7.43），本次把 claim 级
  也统一到新旧两套候选键。

## 明确不改

- **FTS 查询语义**（`NEAR`/`OR` 被字面化、`1=1` 钳成 `11`）：`buildMatchQuery` 只放行字母/数字/
  下划线/连字符，用户输入的特殊字符被剔除属于设计取舍；无注入路径，调用方也处理了空查询。
- **Host 头白名单**：token 走 `Authorization` 头、不落 cookie，且页面无 referrer 泄漏；
  在当前威胁模型下收益低、误伤本地反代风险高。
- **`computeInputsHash` 不含 adjudications**：预览与应用之间的裁决变化不触发 stale，是设计取舍
  （裁决本来就不改来源内容）。

## 验证

```
corepack pnpm typecheck                    # 0 错误
corepack pnpm check                        # 109 文件 / 577 测试、0 依赖违规、覆盖 84 模块
corepack pnpm --filter @lintwiki/web build # index-BygvAqRx.js 177.54 kB
node tools/spike-package/build-portable.mjs
node tools/release/verify-portable.mjs     # 11 项全通过（含 LintWiki.cmd 真实入口）
```

新增测试文件：`packages/llm/tests/{pricing,fallback,http,cache}-s744.test.ts`、
`packages/core/tests/{adjudication-s744,claims-persist-s744,path-guard-realpath,pagekey-collision}.test.ts`、
`packages/storage/tests/migration-s744.test.ts`、`apps/server/tests/claims-filter-s744.test.ts`、
`apps/cli/tests/claims-s744.test.ts`、`apps/web/tests/adjudication-view.test.ts`。
其中 13 条先写成红测（修复前失败），其余为修复后补的回归护栏。
