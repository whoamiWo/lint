# S3 计划：安全应用（apply）与 L0 Lint

状态：已完成（仅 S3）

## 目标

把 S2 的只读预览接到真实写入，并让"任何可疑情况都拒绝覆盖"。同时建立可定位、可去重、可静默的 L0 Lint 问题库。

```text
preview → plan 快照（含 inputsHash、每页 pageHashBefore）
apply   → 重算 inputsHash（不符 → PLAN_STALE，零写入）
        → 逐页校验 pageHashBefore（不符 → PLAN_STALE，零写入）
        → 只写 create/write 的区块，conflict/unknown_baseline 一律跳过
        → 原子替换 + 更新索引与 baseline 哈希
        → 运行 L0 Lint，写入 lint_issues
```

## 交付物

| 模块 | 职责 |
|---|---|
| `core/src/lint/fingerprint.ts` | 稳定指纹：规则+定位+证据，不含时间与随机值 |
| `core/src/lint/rules.ts` | 9 条 L0 规则的常量、严重度、用户文案与修复建议 |
| `core/src/lint/engine.ts` | 在给定页面上运行规则，产出 issue 候选 |
| `core/src/apply/apply-plan.ts` | TOCTOU 校验、按判定写入、索引与 baseline 更新 |
| `storage` | `lint_issues` 表（v3 迁移）+ 去重 upsert + 消失即 resolved |
| `apps/cli` | `apply [--plan <id>] [--json]` 与 `issues` 只读查询 |
| 测试 | 规则单测、apply 集成、TOCTOU、去重、静默保持 |

## L0 规则表

| 规则 ID | 严重度 | 触发 | 定位 |
|---|---|---|---|
| `AUTO_BLOCK_MALFORMED` | Error | 标记缺失/重复/错序/嵌套 | pageKey + 行号 |
| `AUTO_BLOCK_CONFLICT` | Error | 三向判定为 conflict | pageKey + blockKey + 行号 |
| `PLAN_STALE` | Error | apply 时输入或页面已变 | 具体文件路径 |
| `LINK_BROKEN` | Error | 链接目标页面不存在 | pageKey + 行号 |
| `BLOCK_BASELINE_MISSING` | Warning | 区块存在但无历史 baseline | pageKey + blockKey |
| `SOURCE_MISSING` | Warning | 自动区块内条目缺来源标注 | pageKey + blockKey |
| `SOURCE_DELETED` | Warning | 索引中的来源已从磁盘消失 | 来源路径 + pageKey |
| `PAGE_NOT_COMPILED` | Warning | 来源哈希变化但页面未更新 | 来源路径 + pageKey |
| `EMPTY_PAGE` | Info | 页面除标题/区块外无内容 | pageKey |

## 关键设计

1. **全拒而非部分写入**：TOCTOU 失败时整个 apply 零写入并返回 `PLAN_STALE`。理由：部分成功会让用户难以判断状态，且违背"可预期"。
2. **冲突不覆盖**：`conflict` 与 `unknown_baseline` 的区块一律不写，只产出 issue。用户可用编辑器处理后再预览。
3. **baseline 前移**：仅当区块成功写入后，才把 `blocks.content_hash` 更新为 nextHash。跳过的区块保持旧 baseline，确保下次仍能判定冲突。
4. **指纹去重**：`fingerprint = sha256(ruleId|pageKey|blockKey|line|证据摘要)`。同指纹只更新 `last_seen_at`，不改 status；`muted` 不被复活。
5. **消失即 resolved**：本次未出现的 open issue 标记 `resolved`；`muted` 保持静默。
6. **plan 一次性**：`apply` 成功后 plan 状态置 `applied`；重复 apply 同一 plan 返回错误而非重放。
7. **错误文案集中**：规则的用户话术与修复建议集中在 `rules.ts`，CLI 与后续 UI 共用，不散落。

## 验收标准

| # | 判据 |
|---|---|
| 1 | apply 成功后页面写入、索引与 baseline 同步更新；再次 preview 结果为 noop |
| 2 | preview 后修改来源 → apply 返回 `PLAN_STALE`，**零文件写入**，plan 状态置 `stale` |
| 3 | preview 后手动修改页面 → apply 返回 `PLAN_STALE`，零写入 |
| 4 | 手改区块 → apply 不覆盖该区块，产出 `AUTO_BLOCK_CONFLICT`，文件字节不变 |
| 5 | 每条 issue 都有 pageKey + 行号；冲突/来源类另有 blockKey 或 sourcePath |
| 6 | 同一 fingerprint 重复运行不新增 issue，只更新最近出现时间 |
| 7 | 已 `muted` 的 issue 在后续运行中保持 muted |
| 8 | 问题消失后标记 `resolved`，证据再现可重新打开 |
| 9 | 重复 apply 同一 plan 被拒绝，且零写入 |
| 10 | `apply` 写入采用临时文件 + rename；崩溃不留截断文件 |
| 11 | 9 条规则各有测试，负例不误报（代码块、frontmatter、人工区） |

## 已知限制

- 不做裁决与静音 UI（S5），但数据层字段与语义齐备。
- 不做 L1/L2 规则与模型语义判断。
- 不做 CLI 之外的看板。

---

## 实际执行记录（S3 完成）

### 真实命令与结果

| 命令 | 结果 |
|---|---|
| `corepack pnpm typecheck` | 通过 |
| `corepack pnpm test` | **20 文件 / 123 测试全绿** |
| `corepack pnpm depcruise` | 65 模块 / 185 依赖，0 违规 |
| `corepack pnpm check` | 通过 |
| CLI `preview → apply` | 成功写入 `topics/cache.md`，应用后体检无问题 |
| apply CLI 重复执行 | 返回“已经应用过”，不重放 |

### 核心验收结果

- 来源或页面在 preview 后变化：`PLAN_STALE`，零写入，计划标记 `stale`。
- 手改自动区块：不覆盖，生成 `AUTO_BLOCK_CONFLICT`，包含 `pageKey`、`blockKey`、行号。
- 计划成功应用：页面、sources、pages、blocks 索引同步更新；再次预览为空变更。
- L0 issue 按 fingerprint 去重；resolved 可重新打开；muted 后保持静默。
- apply 后对全库运行确定性 Lint，而不只检查变更页。原因是页面可能被手动编辑但来源哈希没有变化；只检查变更页会漏报。
- CLI 新增 `apply`、`issues`、`--json`、`--plan`；应用后若有 Error 级问题退出码为 1。

### 新增错误码

新增 `PLAN_ALREADY_APPLIED`，与 `PLAN_STALE` 分开：重复应用不是文件漂移，而是计划生命周期错误。

### 与计划的偏差

| 偏差 | 原因 |
|---|---|
| L0 体检范围从“计划页面”扩展为“全库 Wiki 页面” | 解决外部手工编辑页面但来源未变时无法发现问题；L0 为本地确定性规则，不调用模型 |
| baseline 仍使用 `blocks.content_hash` | S1 已记录上次生成哈希，S3 暂不引入内容快照；S5 裁决 UI 再补快照展示 |
| apply 未实现进程中断注入测试 | 原子写入函数已覆盖临时文件清理；跨进程 kill 测试留给 S6 e2e |

### 本阶段未做

- 未实现裁决 UI、静音 UI；数据层支持 `setIssueStatus`。
- 未实现 L1/L2 规则、Claim/Evidence 和模型适配。
- 未实现 Web UI 的 apply/issue 页面。