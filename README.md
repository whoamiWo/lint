# LintWiki

LintWiki 是一个**本地优先的 Markdown Wiki 编译器**：把你的 Markdown 笔记放进一个目录，它把笔记里的要点编译成干净、可互链、带来源行号引用的 Wiki 页面；发现坏链、缺来源标注或待更新内容时，列出来交给你决定怎么处理。

它不是又一个笔记编辑器，也不是聊天机器人——编辑仍在 Obsidian、VS Code 或任何你喜欢的编辑器里完成。

## 它能做什么 / 不做什么

**会做：**
- 从 Markdown 笔记抽取标题下的列表要点，生成/更新受管的 `summary`、`entries` 区块，保留逐字文本与 `文件:行号` 来源标注。
- **先预览、确认后再写入**：应用前展示每个页面哪些区块会新增、修改或跳过，以及预计成本。
- 自动保护你的手动修改：自动区块被人改过时标记冲突而不是直接覆盖。
- 本地全文搜索（FTS5）、问题审查与裁决（确认/驳回/合并/暂缓/不再提示）、矛盾结论处理、便携 ZIP 解压即用（内置 Node 运行时，无需安装 Node 或数据库）。

**不会做（有意设计）：**
- 浏览/搜索页面时不调用大模型（读路径零模型、零隐藏费用）；默认本地确定性抽取也无需任何 API Key。
- 不删除你的笔记；来源被删时保留已生成的 Wiki 页面并给出提示。
- 不替代笔记软件（不做实时协作、不做云端同步）。

## 30 秒上手

### 方式 A：Windows 便携包（推荐给普通用户）

1. 解压发布包，双击 `LintWiki.cmd`（会自动打开浏览器并带上一次性访问口令）。
2. 首次启动按向导选择两个目录（默认 `sources` 和 `wiki`，映射策略默认「按目录结构推导」）。
3. 把 `.md` 笔记放进 `sources/`，或者点首页的 **「一键载入示例 Markdown」**。
4. 点 **「预览变更」** → 看清变更内容 → **「应用变更」**。
5. 之后在左侧 **「页面」** 列表点开浏览，或用顶部搜索框全文检索。

> 首次空工作区首页会显示引导卡片，随时能一键载入示例或打开来源目录。

### 方式 B：从源码运行（开发/贡献者）

要求 Node `>= 22.19.0`（内置 `node:sqlite`）与 pnpm 10。

```bash
corepack enable
corepack pnpm install
```

在任意目录准备 `.lintwiki/config.json`（或使用工作区初始化向导）：

```json
{
  "sources": "sources",
  "wiki": "wiki",
  "pageMapping": { "strategy": "directory" }
}
```

然后在该工作区目录运行：

```bash
# 命令行
pnpm --dir <仓库路径> cli preview --root <工作区路径>
pnpm --dir <仓库路径> cli apply --root <工作区路径>
pnpm --dir <仓库路径> cli search <关键词> --root <工作区路径>

# 或启动本地 Web 界面（自动带 token 打开浏览器）
pnpm --dir <仓库路径> cli serve --root <工作区路径>
```

## 写什么样的笔记会被收录

本地默认抽取器（`local-deterministic`）识别一级/二级标题下的列表项（`-` `*` `+` 或 `1.`），忽略代码块与引用块，每条要点都带原始行号：

```markdown
# 缓存策略

## 过期时间
- 接口响应缓存默认保留 60 秒
- 登录态令牌缓存保留 24 小时
```

### PDF 导入（内置文本层 / 可选外部 MinerU）

- **「导入 PDF」**（内置，零外部依赖）：用 JS 提取文字层写入 `sources/imported/*.md`（按页分节）。纯图片扫描件提不出文字时会提示原因。
- **「MinerU 深度导入」**（可选外部适配）：调用你自己机器上已安装的 `mineru` CLI 解析扫描件与复杂排版，结果写入 `sources/imported/*.md` 后照常走「预览变更 → 应用变更」。
  - MinerU 本体是 AGPL-3.0、依赖 Python 与 GB 级模型权重，**LintWiki 绝不下载、内置或打包它**，只在你点击该按钮时通过 `execFile`（不走 shell）调用外部命令，最长等待 5 分钟，结束后清理临时目录。
  - 默认查找 `mineru`；如需指定绝对路径，在 `.lintwiki/config.json` 中配置：`"pdfParser": { "mineruCommand": "/path/to/mineru" }`。

想测试模型抽取（openai / anthropic / ollama）时，在配置中修改 `providers.default`，远端模型需显式 `--allow-remote` 或界面确认才会发送内容。

## 日常循环

1. 在编辑器里改 `sources/` 下的 `.md`。
2. 回到界面：状态栏会自动发现来源变更并提示「检测到 N 处变更」，点 **「预览变更」** 即可（也可以手动点「检查来源」）；不会自动写入。
3. 点 **「应用变更」**。
4. 页面详情会渲染 Markdown，内部链接可直接点击跳页，也可切回「查看原文」。
5. 左侧待处理问题按严重程度分组，点开可查看原文位置与建议，逐条裁决；裁决记录追加写入 `.lintwiki/adjudications.jsonl`。
6. 点击来源的 `文件:行号` 会在界面内打开来源片段抽屉并高亮目标行，无需配置编辑器；需要时仍可用系统编辑器打开。

## 架构与目录

- `apps/cli`：命令行入口与装配根。
- `apps/server`：本地 HTTP 服务（Bearer 口令、路径边界、原子写入、恢复接口）。
- `apps/web`：React 界面。
- `packages/core`：纯领域逻辑（解析、抽取、三方合并计划、Lint、裁决、恢复），只依赖 `StorePort` 抽象。
- `packages/storage`：SQLite 索引与 FTS5（可随时重建的派生索引）。
- `packages/llm`：可选的模型适配层（读路径不引用）。
- `docs/adr/`：关键架构决策记录（写回策略、裁决事实源、SQLite 驱动、摄取时合成、绿色包分发）。

## 开发验证

```bash
corepack pnpm typecheck
corepack pnpm test
corepack pnpm depcruise
corepack pnpm check
```

## 已知限制

- 目前仅发布并验证 Windows x64 绿色包（macOS/Linux 尚未打包验证）。
- 面向单人本地使用，仅监听 `127.0.0.1`，不承诺多进程并发写同一工作区。
- 纯图片扫描 PDF 的内置导入提不出文字层；扫描件需自行安装 MinerU 后用「MinerU 深度导入」，或先用其他 OCR 工具转成 Markdown。
- 远端模型抽取默认关闭，需显式授权才会发送内容。

## 导出静态站点（离线 HTML）

在页面右上角点 **「导出静态站点」**，会把当前 `wiki/` 下全部页面渲染成纯离线 HTML 写入工作区的 `export/` 目录（`index.html` 为目录页），导出后可直接点 **「打开 export 目录」** 双击 `index.html` 在浏览器阅读。

- 页面内的 `[[内部链接]]` 与指向其他页面的相对链接会自动改写为对应 HTML 链接，找不到的链接显示为灰色文字，不产生死链。
- 原始 HTML、`javascript:` 链接与 `wiki:auto` 注释不会写入导出结果，页面带严格 CSP（不加载任何外部脚本/样式/图片）。
- `export/` 不属于 `sources/` 或 `wiki/`，导出操作不会触发来源变更提示，也不会改动任何 Markdown 与索引。

## 从 Obsidian 目录导入（只读复制，不改动原 Vault）

点击页面右上角 **「导入 Obsidian 目录」**，选择本地一个 Obsidian Vault（或其子文件夹）：

- 只读取该目录中的 `.md` 文件（自动跳过 `.obsidian` 配置目录与 `.trash` 回收站），**绝不向原目录写入任何内容**。
- 笔记经清洗后写入 `sources/imported/obsidian/`：frontmatter 的 `tags` 保留为 `#标签` 行，`[[内部链接]]` 原样保留，`![[图片/笔记嵌入]]` 变为「嵌入内容见原 Vault」文字说明（避免导入后全是断链附件），块引用 ID 与 HTML 注释移除。
- 同名文件处理：若目标位置已存在非本功能导入的文件，自动加 `-2` 等序号，绝不覆盖手写笔记；若来自同一 Vault 路径，重新导入会更新对应副本。每次导入结果在状态栏汇总，随后可点「应用变更」（或先「预览变更」）把笔记编译进 Wiki。

## 安全与数据说明

- 所有数据留在本地工作区；`wiki/` 下的 Markdown 本身就是可读的成品，随时可用其他工具打开或纳入 Git。
- 界面 URL 的一次性 `token` 参数会在载入后立即从地址栏清除，不写入 localStorage。
