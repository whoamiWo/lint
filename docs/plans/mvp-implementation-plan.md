# LintWiki MVP 实施计划 v2

> 状态：待确认阶段后实施。本文不含实现代码。
> 项目根目录：`E:/ai/lint`
> 本版依据计划评估修订：压缩脚手架、改垂直切片、冻结 4 项技术决策，并把两条产品纲领写入架构约束。

---

## 1. 两条纲领及其架构后果

### 纲领 A：知识合成在摄取时完成，不在查询时完成

用户不提问、不对话。所有合成结果（页面结构、条目、来源引用、交叉关联）在编译阶段**物化到磁盘 Markdown**。打开 Wiki、浏览面板、查询 API 都只读磁盘，零模型调用。

由此推得的硬约束：

| # | 约束 | 检验方式 |
|---|---|---|
| A1 | 读路径禁止合成：`GET` 类接口、UI 渲染、Obsidian 打开均不触发模型 | 架构测试：`apps/server` 的读路由文件不得 import `packages/llm`；运行期断言 provider 调用计数为 0 |
| A2 | 禁止惰性补全：不得在读取时对缺失内容做摘要、补链、重排 | 代码评审项 + 读路径依赖图规则 |
| A3 | 合成本身必须可审：初始 plan 零模型调用，展示输入范围/provider/model/预估成本；用户授权后才合成，输出再单独审查 | S2 验收项 |
| A4 | 合成必须留存 provenance：每个自动区块记录来源指纹、provider、model、prompt 版本、时间、token 用量 | 数据模型 `BlockProvenance`；S2 验收 |
| A5 | 合成产物自带新鲜度：页面可判断"基于哪版来源、多旧" | 页面 frontmatter `compiled_from` + UI 标记 |
| A6 | 离线即成品：不启动服务也能用 Obsidian 读到完整 Wiki | S6 验收：关掉进程后目录自洽 |

**直接后果**：产品心脏是「扫描 → 预览范围与成本 → 用户授权远端处理（如启用模型）→ 生成候选差异 → 用户审查 → 应用」。初始预览不调用模型、不发网络请求；确定性本地路径可直接生成差异预览。

### 纲领 B：普通用户开箱即用

目标用户不会装 Node、不会用终端、不配环境变量。双击即可用。

由此推得的硬约束：

| # | 约束 | 检验方式 |
|---|---|---|
| B1 | 单一可执行文件分发（Windows 优先），自带运行时，无需预装任何东西 | S2 末 spike；S6 在干净 Windows 虚机验证 |
| B2 | 双击启动 → 自动打开浏览器 UI → 选目录 → 点"编译" | S5/S6 验收 |
| B3 | 默认后端不依赖任何 API key：`local-deterministic` 抽取器产出可用 Wiki | S1 起默认 provider；S3 验收 |
| B4 | 模型是可选增强，配置前须展示"将发送哪些文件、预估成本"，可按目录排除 | S4/S5 验收 |
| B5 | UI 文案不出现 plan/apply 等工程术语；用"预览变更""应用变更" | S5 文案评审 |
| B6 | 无 Git、无终端、无 Obsidian 也必须能完成主流程 | S6 验收 |
| B7 | 出错给人话 + 下一步操作，不抛堆栈 | S3 起错误码 → 文案表 |

**直接后果**：UI 不是附属品而是默认入口；CLI 是高级用户路径；模型层必须可完全缺席；打包可行性必须**在 S2 就验证**，不能留到最后。

---

## 2. 已冻结的技术决策

| ADR | 决策 | 内容摘要 | 影响 |
|---|---|---|---|
| **ADR-001** | 写回策略 | remark 仅用于**读取** AST 与 `position`。写回一律"原文切片 + 区间替换"。**禁止** `remark-stringify` 落盘 | 保证字节级保真；否则直接放弃 remark 改自研行扫描 |
| **ADR-002** | 裁决真源 | Markdown 页面 + `.lintwiki/adjudications.jsonl`（追加只写）为真源；SQLite 为**可删可重建**的物化索引；baseline 存 `.lintwiki/baselines/` | 允许"删库重建"验收；裁决不丢 |
| **ADR-003** | SQLite 驱动 | 首选 `node:sqlite`（`DatabaseSync`，无原生模块，利于单文件打包）。开发期与打包均注入 `--experimental-sqlite`（Node 22.19）。全部访问经 `DatabasePort` 隔离；若遇 API 缺口退回 `better-sqlite3`，代价为每平台各自打包 `.node` | 打包可行性优先于 API 丰富度 |
| **ADR-004** | 阶段重排 | S0 压缩到 0.5 天；S1 直接做**垂直切片**（一个来源 → 一个页面 → 一个区块，走完 plan→apply）；LLM 包后移至 S4；API 层 `apps/server` 从 S1 即存在 | 提前暴露全部真实风险 |
| **ADR-005** | 分发形态 | 便携式单文件可执行；工作区默认在可执行文件同级 `LintWiki/`，可改。打包工具 S2 末 spike 二选一（`@yao-pkg/pkg` 优先，Node SEA 备选） | 决定是否能满足纲领 B |

详细的 ADR 见 `docs/adr/`。

---

## 3. 首次编译与增量编译的界定（消除约束矛盾）

"禁止全量重写"与"首次导入 1000 篇"必须区分：

| 概念 | 定义 | 允许 |
|---|---|---|
| **Bulk create（首次物化）** | 目标页面**尚不存在**时创建 | 允许，但须分批、可中断、可续跑，且不覆盖任何已存在的用户文件 |
| **Incremental update** | 页面已存在，只替换受影响自动区块 | 唯一允许的更新方式 |
| **Forbidden full rewrite** | 对已存在页面整体重新生成并覆盖 | 禁止，无开关 |

配套规则：

1. 页面已存在但无 `wiki:auto` 标记 → 视为用户文件，**拒绝写入**，报 `PAGE_NOT_MANAGED`。
2. Bulk create 每批上限可配置（默认 20 页），批间写检查点；中断后从检查点续跑，已完成的不重复合成长度计费。
3. 首次编译也生成 plan（内容为 create 动作），同样需用户确认，不静默写入。

---

## 4. 阶段划分（修订）

| 阶段 | 工时 | 目标 | 关键交付 | 退出条件（可验收） |
|---|---|---|---|---|
| **S0** 骨架与契约 | 0.5d | 工程基线 + 契约冻结 | pnpm workspace、TS、Vitest（单根配置，不用已弃用的 workspace 文件）、dependency-cruiser、zod 配置 schema、错误码表、`apps/server` health、round-trip 保真测试、ADR-001~005 | 三条命令通过；**故意注入越界 import / 类型错误 / 失败测试均能被拦**；ADR 落盘 |
| **S1** 垂直切片（无模型） | 1.5d | 打通最小闭环 | 扫描与内容哈希、pageKey 映射、auto block 解析、区间替换写入、SQLite port + `node:sqlite` 实现、`local-deterministic` 抽取器、fixture 生成器 | 1 来源 → 1 页面 → 1 区块全链路；人工区字节不变；重复执行幂等；删除索引可重建 |
| **S2** 增量 plan + 打包 spike | 2.5d | 只算相关范围；证明可分发 | 依赖图、受影响集合、三向 diff、`inputs_hash`、不调模型的批量成本预估、provenance 落库、**打包 spike（0.5d，二选一落地）** | 改 1 来源只动相关区块；同输入预览稳定、不写文件、不发网络请求；生成的 exe 能在干净目录启动并读写 SQLite |
| **S3** apply + L0 Lint | 2.5d | 安全写入与问题定位 | 原子写入、TOCTOU 校验、区块基线冲突拒绝、9 条 L0 规则、fingerprint、错误码→人话文案表 | 手改区块 → 拒绝写入并出 issue；plan 后改文件 → 明文报错且零写入；每个 issue 有 pageId + 行号 |
| **S4** Provider 与冲突候选 | 2d | 模型只能产候选 | ports/adapters、OpenAI/Anthropic/Ollama + `local-deterministic`、结构化输出 schema 校验、`CLAIM_CONFLICT` 候选、缓存、成本计量 | mock 全绿；无 key 全流程可用；冲突只出 issue；换 model 只失效对应块 |
| **S5** UI（默认入口）+ CLI | 2.5d | 普通用户闭环 | 首启向导、预览变更、逐块 diff、问题列表与抽屉、裁决、健康概览、完整 CLI、token 鉴权 | 全程不碰终端完成 init→编译→裁决；文案无工程术语 |
| **S6** 稳定性与分发 | 1d | 可交付 | 12 项阻断测试、性能基线、干净虚机安装验证、恢复文档、样例项目 | 20 轮混合操作零丢失；关服务后目录可用 Obsidian 直读 |

合计约 12 人日。评估结论：S0 不再是独立"阶段"，而是半天冲刺；第一个交付物是垂直切片。

---

## 5. 架构边界（含"读路径零模型"守卫）

```
apps/cli   ─┐
apps/web   ─┼→ apps/server → packages/core → packages/storage
            │                       │
            │                       └→ packages/llm (仅 ports 实现，被 core 注入)
            └→ 可直连 core（CLI 高级路径），但共用同一错误码与 JSON 形状
```

强制规则（写入 `.dependency-cruiser.cjs`）：

| 规则 | 含义 |
|---|---|
| `core` 不得 import `apps/*` | 领域不被表现层污染 |
| `storage` 不得 import `core` 业务模块 | 仓储只认端口类型 |
| `server` 的读路由模块不得 import `llm` | 纲领 A1 的机械化守卫 |
| `llm` 只 import `core/ports` | 依赖倒置，避免双向耦合 |
| `core` 不得 import `react`/`vite` | 领域与 UI 解耦 |

ports 定义位置：`packages/core/src/ports/` —— `ClaimExtractor`、`DatabasePort`、`FileSystemPort`、`ClockPort`、`CostMeter`。DTO 为纯类型，无外部依赖。

---

## 6. 目标文件树（S0 + S1 完成后形态）

```
E:/ai/lint/
  package.json                      # pnpm.onlyBuiltDependencies: esbuild
  pnpm-workspace.yaml
  tsconfig.base.json
  vitest.config.ts                  # 单根配置 + include 过滤（vitest.workspace.ts 已废弃）
  .dependency-cruiser.cjs
  .gitignore  .npmrc  .editorconfig
  docs/
    plans/mvp-implementation-plan.md
    adr/ADR-001..005.md
  apps/
    cli/        src/index.ts, src/commands/, tests/
    server/     src/index.ts, src/routes/{read,write}.ts, src/auth.ts, tests/
    web/        index.html, vite.config.ts, src/{main.tsx,App.tsx,styles.css}
  packages/
    core/
      src/ports/db.ts               # DatabasePort（其余 ports 按需添加）
      src/config/schema.ts          # zod
      src/errors/codes.ts           # 错误码单一来源
      src/markdown/{scan.ts,block.ts}   # block.ts: 解析 + 区间替换
      src/plan/  src/apply/  src/lint/  src/synth/
      tests/
    storage/                        # S1 创建：src/db/{node-sqlite.ts,better-sqlite3.ts} + repo/ + migrate/
    llm/                            # S4 创建
  tools/
    bench.ts
    fixture-gen.ts                  # 确定性 MD 生成器
    spike-package/                  # S2 打包验证
```

`packages/llm` 在 S0/S1 **不创建**：空包是假边界，等 S4 有真实实现再建。`packages/storage` 同理推迟到 S1，S0 只在 `core` 内冻结 `DatabasePort` 形状。

---

## 7. S0 详细计划（当前建议立即执行）

### 范围

工程骨架、契约冻结、守卫机制、ADR。不写 schema、不实现编译、不调模型、不碰用户 Markdown。

### 任务

1. pnpm workspace + TS project references + 路径别名。
2. Vitest 配置用 `test.projects`（`vitest.workspace.ts` 已 deprecated）。
3. `apps/server` 最小服务：`GET /health`，绑定 `127.0.0.1`，token 从启动参数读取。
4. `apps/web` 冒烟页：仅显示版本与 `/health` 结果（证明 Vite + Tailwind 链路通，不是产品 UI）。
5. `packages/core/src/errors/codes.ts`：错误码枚举 + 退出码映射 + 用户文案字段。
6. `packages/core/src/config/schema.ts`：zod 定义 `sources`、`wiki`、`ignore`、`pageMapping`、`blockKeys`、`providers`。
7. `packages/core/src/markdown/block.ts` 的**契约测试**（先写测试）：CRLF、BOM、中文全角、代码块内伪标记、多个区块、标记错序。
8. round-trip 保真测试：raw 解析后不经序列化，替换一个空区间，输出必须与原文逐字节相同。
9. dependency-cruiser 五条规则。
10. `tools/fixture-gen.ts`：确定性生成 N 篇 MD（固定随机种子）。
11. ADR-001~005 落盘。

### 验收标准

| # | 判据 | 类型 |
|---|---|---|
| 1 | 干净目录 `pnpm install` 成功，锁文件提交；`pnpm.onlyBuiltDependencies` 含 esbuild | 正向 |
| 2 | `pnpm typecheck` / `pnpm test` / `pnpm depcruise` 全部退出码 0 | 正向 |
| 3 | 故意加入 `core → apps/cli` 的 import，`pnpm depcruise` 退出码非 0 | **反向** |
| 4 | 故意加入类型错误，`pnpm typecheck` 退出码非 0 | **反向** |
| 5 | 故意让 1 个测试失败，`pnpm test` 退出码非 0 | **反向** |
| 6 | block 解析测试覆盖 CRLF/BOM/全角/代码块伪标记，全绿 | 正向 |
| 7 | 启动 server 后 `/health` 返回 200 且仅监听 `127.0.0.1`；无 token 返回 401 | 正向 |
| 8 | Web 冒烟页能读到 `/health` 结果 | 正向 |
| 9 | ADR-001~005 全部落盘，每条包含"决策/理由/后果/失效条件" | 正向 |
| 10 | `pnpm test` 无网络依赖；`git diff --exit-code test/fixtures` 通过 | 正向 |
| 11 | S0 结束时不存在 SQLite schema、不存在模型请求、不存在对 `wiki/` 的写入路径 | 反向核查 |

### 风险

| 风险 | 处置 |
|---|---|
| 本机无 pnpm | 开工前 `corepack enable pnpm` 或 `npm i -g pnpm`（需授权） |
| `node:sqlite` 在 22.19 需 flag | 统一经 `NODE_OPTIONS`/启动参数注入，测试与打包共用同一入口脚本 |
| remark 保真假设不成立 | 若 round-trip 测试暴露问题，S0 内即降级为自研行级扫描器（ADR-001 的失效条件已写） |

---

## 8. 后续阶段验收门槛（摘要）

**S1** 垂直切片：1 来源 → 1 页面 → 1 区块；区块外字节不变；二次执行 `wrote=0`；`local-deterministic` 产出条目带来源行号；删 `index.sqlite` 后重建结果一致（ADR-002）。

**S2** 增量 plan：改 1 来源只列相关页面与区块；初始预览稳定可复算且零网络请求；显示输入范围/provider/model/预估 token 与成本；用户授权后才生成候选差异，provenance 写入 `BlockProvenance`；**打包 spike 产出可运行的 exe**（可只支持 index 路径）。

**S3** apply + Lint：手改区块 → `BLOCK_CONFLICT` 且零写入；plan 后文件变更 → `PLAN_STALE` 且零写入；崩溃后原文件完整；每个 issue 有 `pageId` + 行号，claim 相关有 `claimId`；冲突只出 issue。

**S4** Provider：mock 全绿；无 key 全流程可用；结构化输出经 schema 校验，无证据的 claim 不入页面；换 model 只失效对应 `BlockProvenance` 的块；`llm` 不出现在读路由依赖里。

**S5** UI：不碰终端完成 初始化 → 预览变更 → 应用 → 看问题 → 裁决；文案零工程术语；所有写操作经 server；页面详情可跳到来源行号。

**S6** 分发：干净 Windows 环境双击 exe 可用；关进程后 Wiki 目录可被 Obsidian 直读；20 轮混合操作零人工区丢失；`doctor` 三方一致性通过。

---

## 9. 打包与分发方案

| 项 | 方案 |
|---|---|
| 运行时 | 随包携带 Node（SEA 或 pkg 内置） |
| SQLite | `node:sqlite`，避免原生 `.node` 资产；注入 `--experimental-sqlite` |
| Web 资源 | `vite build` 产物作为资产内嵌，由内嵌 server 提供 |
| 启动 | 双击 exe → 选端口（默认 7420）→ 生成一次性 token → 自动打开默认浏览器；`--no-open` 可关 |
| 工作区 | 默认 exe 同级 `LintWiki/`（sources/ wiki/ .lintwiki/），首启向导可改 |
| 无 UI 兜底 | 同目录生成 `report.md` 静态报告，Obsidian 可读 |
| 目标平台 | P0 仅 Windows x64；macOS/Linux 在 S6 后按同一脚本扩展 |
| 失败处理 | 打包后立即跑 `--self-check`（建库、读写、解析一个 fixture 区块） |

---

## 10. 交付节奏（每阶段固定）

1. 更新该阶段计划（目标、文件树、验收标准、风险）。
2. 先写/改测试，确认测试失败。
3. 实现至测试通过。
4. 输出真实变更清单与 diff。
5. 报告真实执行的命令与结果；未执行的明确标注。
6. 不实现下一阶段功能；需改计划时先改计划并说明。

---

## 11. 主要风险

| 风险 | 影响 | 规避 |
|---|---|---|
| remark 保真不成立 | 破坏唯一真源 | S0 的 round-trip 契约测试即刻暴露；已预置降级为行级扫描 |
| `node:sqlite` 能力不足 | 需换驱动 | 全部经 `DatabasePort`；双实现共存，切换 ≤1 天 |
| 单文件打包失败 | 纲领 B 破产 | S2 末 spike 强制验证；pkg 与 SEA 双路线；失败则降级为"绿色免安装压缩包 + 内置 node.exe" |
| 摄取时合成长任务 | 用户放弃 | 分批 + 检查点续跑 + 进度可见 + 成本预估闸门 |
| 首次导入量大 | 成本与时间失控 | 默认 `local-deterministic` 零成本；模型需显式开启并预览估算 |
| 普通用户误改自动区块 | 内容冲突 | 三方合并默认拒写 + 人话提示 + 一键"以我的版本为基线" |
| 索引与文件漂移 | 状态错乱 | `doctor` 三方校验（文件/JSONL/SQLite）+ 重建路径 |
| 读路径悄悄调模型 | 违背纲领 A | depcruise 规则 + 运行期 provider 计数断言 |

---

## 12. 开工前置条件（需确认）

1. **pnpm 缺失**：是否允许我执行 `corepack enable pnpm`（推荐）或 `npm i -g pnpm`。
2. **无 Git 仓库**：是否初始化 Git 并做首次提交（后续"fixtures 未被污染"校验依赖它）。
3. **阶段确认**：是否从 S0 开始（建议），或直接跳到指定阶段。
4. **平台锁定**：P0 是否只需 Windows x64。

计划与 ADR 已落盘。当前不创建任何代码文件。
