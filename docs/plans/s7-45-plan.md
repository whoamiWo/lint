# S7.45 三方并行审计：修复 22 个缺陷（7 高）

## 范围与原则

继续逐阶段审计实际运行链路，先复现再加回归测试，保持 core 纯逻辑、storage 持久化、CLI/Web/server 适配层边界；不新增依赖。缺陷修复不改变已有 claimKey、Lint 指纹迁移与错误码契约。

## 修复摘要

### 1. Markdown、抽取与索引（高）

- 统一 LF、CRLF、孤立 CR 的行号与 UTF-16 偏移，frontmatter 按原始偏移切片，不再错位。
- 只剥离真正成对的行内强调，保留 `snake_case`、下划线标识符；统一来源 code-span 的编码、转义与 repair-index 解析，含反引号/`]`/`|` 的路径可 round-trip，已接受 claim 不会因 apply 重建索引而丢失。
- 抽取支持有序列表、`+` 列表、setext 标题与 H1 区域；跳过真正的缩进代码块；不再误把标记当可写区块。
- 空变更 apply 容忍尚未创建的 wiki 目录；删除来源后收敛 pages、blocks、claims、FTS 幽灵行；pageKey 仅大小写不同时跳过并告警，避免互相覆盖。
- Lint 问题与页面渲染共用来源行解析，避免同一种来源语法两处判定不一致。

### 2. 搜索（中高）

- 非标点按分隔符处理，不拼接：`node.js` → `"node js"`，避免搜不到索引中不存在的 `nodejs`。
- 假名、谚文与中文采用逐字 token 短语；中文内部空格保留相邻语义；引号/星号等 FTS 语法字符被剔除。
- 摘要和前端高亮使用与 MATCH 一致的清洗词；修复 `makeSnippet` 原查询找不到时退化为开头截断、长命中词被截掉的问题。
- `searchPages` 的 limit 必须是正整数，并增加 rowid 稳定排序；Web 的纯函数不通过 Vite 无法解析的 workspace 子路径导入。

### 3. CLI、存储与启动（高）

- 新增 `apps/cli/src/main.ts` 动态加载主程序，确保 SQLite 实验警告过滤先于静态依赖加载；避免打包后主入口重复执行导致版本输出两行、便携自检 JSON 失败。
- `SqliteStore` 构造器兜底过滤，并同时处理 `emitWarning` 与 Node 默认 warning 监听器；其他警告仍输出。
- store 创建、doctor/search/claims/conflicts 都纳入诊断错误边界；损坏索引统一 `DB_ERROR`，不再静默退出 2 或泄漏裸 sqlite 错误。
- 损坏 `runs.summary` JSON/非对象统一 `DB_ERROR`，`/api/status` 不再返回 500 INTERNAL。
- 覆盖映射工具支持副作用 import，避免把启动过滤模块误报为无测试。

### 4. Web token 核对

- 保留一次性启动 URL 读取后立即清除地址栏、仅使用 Bearer header、不写 localStorage；API 仍校验 Authorization，查询参数不被当作凭据。
- 未新发现可复现的 token 泄漏；修复前端高亮边界时未改变凭据链路。

## 验证

- `corepack pnpm typecheck`：通过。
- `corepack pnpm check`：依赖边界、覆盖映射、117 测试文件/610 测试通过。
- `corepack pnpm --filter @lintwiki/web build`：通过。
- `corepack pnpm build:portable`：绿色包自检通过，版本、初始化、SQLite、Web、preview 均正常。
- `corepack pnpm verify:portable`：干净环境、真实 `LintWiki.cmd`、首页、有效页面、apply/search/issues、二次 preview 幂等、删索引重建、编码 `..` 穿越拒绝全部通过。
- 正式入口 `--help` 与命令执行 stderr 不再出现 `ExperimentalWarning`；损坏索引的 search/claims/conflicts/preview 均返回 2 并输出可读诊断。
