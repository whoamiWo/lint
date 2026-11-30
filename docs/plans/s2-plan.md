# S2 计划：增量预览（plan）与打包 spike

状态：已完成（仅 S2）

## 目标

在 S1 已能"直接写入"的基础上，插入**只读的增量预览**能力，让用户在写入前看到确切影响范围与成本；同时完成分发可行性验证。

```text
scan 索引 → 构建 plan（不写文件、不调模型）
           → 逐页面/区块 diff + 影响范围 + 成本估算
           → 用户审查（CLI 摘要 / JSON）
           → （S3）apply 校验 inputs_hash 后写入
```

## 交付物

| 模块 | 职责 |
|---|---|
| `core/src/markdown/links.ts` | 用 remark AST 提取 wikilink 与标准链接，带行号，跳过代码块 |
| `core/src/plan/types.ts` | zod 定义的 `CompilePlan`，同时是持久化校验 |
| `core/src/plan/diff.ts` | 行级 LCS diff 与增删统计 |
| `core/src/plan/three-way.ts` | 纯函数三向判定（baseline / current / next） |
| `core/src/plan/build-plan.ts` | 扫描 → 变更 → 映射 → 抽取 → 判定 → 影响范围 → 成本估算 |
| `storage` | `plans` 表、schema 升至 v2；区块基线直接用 `blocks.content_hash`（无需额外快照表） |
| `apps/cli` | `preview` 命令（只读，不写 Markdown） |
| `tools/spike-package/` | 打包验证脚本与结论 |

## 关键设计

1. **零副作用**：`buildPlan` 不写 Markdown、不写 baselines、不发网络请求。唯一写入是 `plans` 表的计划快照（用于 S3 的 apply 与 UI）。
2. **inputs_hash**：由所有来源内容哈希 + 配置哈希 + 编译器版本 + blockKeys 生成。S3 在 apply 前重算并比对，不一致即 `PLAN_STALE`。
3. **影响范围两层**：
   - 内容写入集合：仅变更来源直接映射的页面与区块。
   - 检查集合：上述页面 + 一层入链页面（只计入统计，不进 pages）。
4. **三向判定**（S3 复用同一函数）：
   | 条件 | 动作 |
   |---|---|
   | current == baseline | `write` |
   | current == next | `noop` |
   | current != baseline 且 != next | `conflict`（不写入） |
   | 无 baseline 且页面已存在 | `unknown_baseline`（S3 视为需人工确认） |
   | 区块缺失/结构错误 | `malformed` |
5. **成本估算**：`tokens = ceil(chars / 2)`（中文保守估算）。`local-deterministic` 成本为 0；远端按可配置单价。超过 `batch.confirmAboveTokens` 时 `requiresConfirmation = true`。
6. **不猜测**：映射失败、链接目标不存在（S3 才报 Lint）都不阻塞预览，只记入 `warnings` 与 `skipped`。

## 验收标准

| # | 判据 |
|---|---|
| 1 | 修改 1 个来源只把其页面列入 `pages`；不相关页面不出现 |
| 2 | 预览不修改任何 Markdown 文件，不写 baselines |
| 3 | 同一输入连续预览，`pages`、`diff`、`inputsHash` 完全一致 |
| 4 | `inputs_hash` 在来源内容或配置变化后改变 |
| 5 | 三向判定覆盖 write / noop / conflict / malformed / unknown_baseline 五种情形 |
| 6 | 每个区块 diff 给出行级 added/removed 数量与摘要 |
| 7 | 影响范围统计包含一层入链页面，并在 `scope.uncheckedPages` 中体现 |
| 8 | 预览不含任何网络请求；`local-deterministic` 估算成本为 0 |
| 9 | 已有页面缺自动区块时，plan 标记 `not_managed` 且不生成写入内容 |
| 10 | `plans` 表可读回计划；删除 `index.sqlite` 不影响 Wiki 文件本身 |
| 11 | 打包 spike 有可复现脚本与明确结论（成功或降级方案） |

## 打包 spike 路线

1. 优先：`esbuild` 打包为单文件 CJS → 复制 `node.exe` → 绿色免安装目录（`LintWiki.cmd` 启动）。
2. 其次：`@yao-pkg/pkg` 生成单 exe。
3. 若两者都受阻（例如需外网下载 base binary），记录阻塞点，并验证"内置 node.exe + 单 JS + 静态资源"这一降级形态确实可运行。

spike 判定标准：在干净目录双击/命令行启动后能（a）读取 SQLite，（b）提供静态页面，（c）完成一次 preview。

## 已知限制（本阶段不解决）

- 不实现 apply 的 TOCTOU 校验与拒绝写入（S3）。
- 不做 Lint 规则与 issue 表（S3）。
- 不落 `BlockProvenance`（S3 在写入时落库；S2 仅在计划中携带）。
- 不实现真实模型调用与成本精算（S4）。

---

## 实际执行记录（S2 完成）

### 真实命令与结果

| 命令 | 结果 |
|---|---|
| `pnpm add unified remark-parse --filter @lintwiki/core` | 成功（安装耗时约 4 分钟，registry 较慢） |
| `pnpm typecheck` | 通过 |
| `pnpm test` | **16 文件 / 92 测试全绿**，约 2.3s |
| `pnpm depcruise` | 56 模块 / 137 依赖，0 违规 |
| `pnpm check` | 通过 |
| `node tools/spike-package/build-portable.mjs` | 成功，自检输出 `0.2.0` |
| 打包产物执行 `preview --json`（干净工作区） | 成功：pageKey `note`、成本 0、创建 `index.sqlite` |
| `LintWiki.cmd --version`（PowerShell） | `0.2.0` |
| `LintWiki.cmd preview`（打包产物，PowerShell） | 成功，输出预览摘要（中文编码在 PowerShell 控制台显示乱码，但内容正确） |

### 额外补充的能力

- CLI 新增 `--root <工作区>`：无需 `cd` 即可预览任意目录（开发期 `pnpm cli` 固定为仓库根目录，否则无法验证）。
- 来源删除时 plan 输出 `source_removed` 页面条目与警告，明确“保留页面、不自动删内容”。

### 三向判定的实现取舍

S1 已在 `blocks` 表记录生成内容的哈希，因此 S2 不需要额外 baseline 快照表即可判定“用户是否手改过区块”：

```
baselineHash = blocks.content_hash（上次生成）
currentHash  = 当前区块内容哈希
nextHash     = 本次生成内容哈希
```

这与纯函数 `classifyBlock` 解耦：S3 若要引入内容快照（用于裁决对比），只需把 baseline 换成内容而不改判定逻辑。

### 修复的真实缺陷

| 缺陷 | 修复 |
|---|---|
| `normalizeLinkTarget` 把盘符路径归一化成 `abs/x`，可能误匹配无关页面 | 盘符路径返回空串，`extractLinks` 跳过 |
| 本地 provider 也会触发“需确认成本” | 本地成本恒 0 且不需要授权；只有远端 provider 在超阈值时要求确认 |
| 首次预览会把 `changedSources` 类别误标为 `modified` | 以 `pageKey === null` 判定为 `added` |

### 与计划的偏差

| 偏差 | 原因 |
|---|---|
| 未建 `baselines` 表 | `blocks.content_hash` 已提供 baseline 语义，避免冗余存储 |
| `PlanBlock` 用 hash 而非内容快照 | 判定只需哈希；内容 diff 放在 `diff.rows` |
| 打包采用“绿色目录包”而非单 exe | 单 exe 路线需外网 base binary；先证明运行时/SQLite/preview 兼容性（详见 `tools/spike-package/RESULT.md`） |
| 未落 `BlockProvenance` 表 | 计划中已携带 `sourceHashes`/`provider`；写入时落库属于 S3 的 apply 职责 |

### 本阶段未做的事

- 未实现 apply 的 `PLAN_STALE` 校验与拒绝写入。
- 未实现任何 Lint 规则与 issue 表。
- 未调用任何模型，未产生网络请求。
