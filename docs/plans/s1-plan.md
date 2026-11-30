# S1 计划：垂直切片（无模型）

状态：已完成（仅 S1）

## 目标

打通最小真实闭环，验证全部高风险假设：

```
sources/note-0.md
  → 扫描 + 内容哈希
  → pageKey 映射（explicit / frontmatter / directory）
  → local-deterministic 抽取（带来源行号）
  → 生成 auto block 内容
  → 写入 wiki/<pageKey>.md（原子替换）
  → 索引落 SQLite
```

不涉及：模型调用、plan/apply 分离、区块基线冲突检测、Lint 规则、UI。

## 交付物

| 模块 | 职责 |
|---|---|
| `core/src/ports/store.ts` | `StorePort` 仓储端口（core 不依赖 SQLite） |
| `core/src/markdown/frontmatter.ts` | 轻量 frontmatter 解析（无第三方依赖） |
| `core/src/markdown/scan.ts` | 递归扫描 + sha256 + 忽略规则 |
| `core/src/mapping/page-key.ts` | 三级映射与失败原因 |
| `core/src/synth/local-deterministic.ts` | 确定性抽取，条目带原始行号 |
| `core/src/page/render.ts` | 区块内容与页面骨架生成 |
| `core/src/slice/apply.ts` | 编排：扫描 → 抽取 → 渲染 → 原子写入 → 索引 |
| `storage/src/db/node-sqlite.ts` | `DatabasePort` 的 `node:sqlite` 实现 |
| `storage/src/schema.ts` | DDL + schema 版本 |
| `storage/src/store.ts` | `StorePort` 实现 |
| `apps/cli` | 新增 `scan`（只读建索引） |

不暴露写入 CLI：写入能力先只由集成测试驱动，等 S2 `plan/apply` 落地后再给用户入口。

## 关键技术决策

1. **不使用 remark 写回**：本阶段不需要 AST，行扫描即可满足抽取与定位（ADR-001）。S2 需要链接图时再引入 `unified/remark`，仅用于读取。
2. **原子写入**：同目录临时文件 → `writeFile` → `rename`；失败不覆盖原文件。
3. **页面已存在但无自动区块 → 拒绝写入**：报 `PAGE_NOT_MANAGED`，绝不自动补标记。
4. **幂等由内容相等判定**：`replaceBlockContent` 返回 `changed: false` 时不写文件、不更新时间。
5. **索引可重建**：删除 `index.sqlite` 后重新扫描，`sources` 表内容与删除前逐字段一致。

## 路径与命名约定

- `path` 一律使用 POSIX 分隔符的**相对**路径，禁止绝对路径与 `..`。
- `pageKey` 形如 `topics/cache`，与 `wiki/<pageKey>.md` 一一对应。
- 目录策略：去 `.md` → 分段 slug 化（小写、空格转 `-`、剔除非法字符）→ 保留层级。
- 映射失败进入 `skipped`，不猜测、不静默改用目录策略。

## 验收标准

| # | 判据 |
|---|---|
| 1 | 1 个来源 → 1 个页面 → 2 个区块（summary/entries）全链路成功 |
| 2 | 区块外内容逐字节不变（人工标题、人工段落、CRLF 均保留） |
| 3 | 同输入连续执行两次：第二次 `changedSources` 为空、`writtenFiles` 为空 |
| 4 | 抽取条目带来源文件名与原始行号，行号指向该条目所在行 |
| 5 | 删除 `index.sqlite` 后重新扫描，`sources` 快照与删除前一致 |
| 6 | 已存在但无自动区块的页面被跳过，原因 `not_managed`，文件内容不变 |
| 7 | 代码块内的列表项不被抽取；frontmatter 内的 `- xxx` 不被抽取 |
| 8 | 映射失败的来源进入 `skipped`，不创建任何页面 |
| 9 | 写入采用临时文件 + rename；测试断言目录内无残留临时文件 |
| 10 | `pnpm typecheck` / `depcruise` / `test` 全绿；新增规则：core 不得 import storage |

## 已知限制（本阶段不解决）

- 无 plan 审查、无用户确认、无成本预估。
- 无区块基线比较，手改区块会在本次覆盖（S3 修正）；本阶段靠"页面必须已有标记"兜底。
- 无 Lint 规则、无 issue 表。
- 无并发写保护（S3 的 `PLAN_STALE`）。

---

## 实际执行记录（S1 完成）

### 真实命令与结果

| 命令 | 结果 |
|---|---|
| `corepack pnpm install` | 新增 `@lintwiki/storage` workspace 包，锁文件已更新 |
| `corepack pnpm typecheck` | 通过；首次因 `extractEntries` 选项传参与 `meta` 表未建报错已修正 |
| `corepack pnpm test` | **11 文件 / 67 测试全绿**，约 1.9s |
| `corepack pnpm depcruise` | 43 模块 / 88 依赖，0 违规（新增 `core-no-storage`） |
| `corepack pnpm check` | 通过 |
| `corepack pnpm --filter @lintwiki/web build` | 构建成功，无回归 |
| `tsx tools/e2e-driver.ts <ws> scan` | `written: []`，未写 Wiki |
| `tsx tools/e2e-driver.ts <ws> apply` | 创建 `topics/cache.md`，两个区块均已写入 |
| 二次 `apply` | `changed: []`、`written: []`，幂等生效 |
| 真实页面人工区验证 | `# 人工写的标题` 与 `## 人工备注` 段落完整保留 |
| 300 文件扫描基准 | 60–74ms（外推 1000 文件约 200–250ms，远低于 5s 目标） |

### 真实产物（工作区 `/tmp/lw`）

```md
# 缓存决策

<!-- wiki:auto:start key=summary -->
来源：`adr/cache.md` · 2 条要点
<!-- wiki:auto:end key=summary -->

<!-- wiki:auto:start key=entries -->
- 使用本地缓存。（来源：`adr/cache.md:8`）
- 过期时间十分钟。（来源：`adr/cache.md:9`）
<!-- wiki:auto:end key=entries -->
```

行号 8/9 与来源文件实际行一致；人工区零触碰。

### 修复的真实缺陷

| 缺陷 | 修复 |
|---|---|
| `meta` 表不存在时查 schema_version 抛错 | 先查 `sqlite_master` 再决定初始版本 |
| 条目文本已以 `。` 结尾时渲染出双句号 | 末尾标点检测后再补句号 |
| 先 `scan` 后 `apply` 时同哈希来源被判为无需处理 | 引入 `pageKey === null` 时的 `needsSynthesis` |
| unmapped 来源被写成已处理，修正配置后不再重试 | unmapped 不落 `sources` 表 |
| 页面读取的非 ENOENT 错误被当成"页面不存在" | 只有 `ENOENT` 视为新建，其余抛 `IO_ERROR` |
| 创建页面的区块计数未计入 | 新建时按 `blockKeys.length` 计入 |
| `blockKeys` 配置任意值时静默回落 summary | 非 `summary`/`entries` 直接报 `CONFIG_INVALID` |

### 与计划的偏差

| 偏差 | 原因 |
|---|---|
| 未引入 `unified/remark` | 本阶段只需行级定位与标记扫描，手写扫描更可控且有测试；S2 处理链接图时再引入，仅用于读取 |
| `core-no-storage` 规则限定到 `packages/core/src/` | 集成测试必须使用真实 SQLite 实现；生产代码仍受约束 |
| 新增 `tools/e2e-driver.ts` 后删除 | 仅用于手动验证；后续基准工具统一进 `tools/` |
