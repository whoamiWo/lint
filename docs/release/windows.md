# Windows x64 发布说明

状态：P0 绿色包（ZIP），非单 exe。平台仅 Windows x64。

## 交付形态

`dist-portable/` 目录即产品内容：

| 文件 | 作用 |
|---|---|
| `node.exe` | 自带运行时（约 82 MB），无需安装 Node |
| `lintwiki.mjs` | 全部逻辑（约 420 KB） |
| `web/` | 界面静态资源 |
| `LintWiki.cmd` | 双击启动：创建工作区并打开浏览器 |
| `SelfCheck.cmd` | 双击自检：检查运行时、SQLite、Web 资源（只读，不改文件） |

## 首次使用

1. 解压 ZIP 到任意可写目录（不要放在 `Program Files`，避免权限问题）。
2. 双击 `LintWiki.cmd`。
3. 首次运行会在同目录创建 `LintWiki-Workspace/`：
   - `.lintwiki/config.json`：工作区配置
   - `sources/`：放入你的 Markdown 来源
   - `wiki/`：生成的 Wiki（Obsidian 可直接打开）
4. 浏览器自动打开本地界面。界面会从启动地址读取口令、立即清除地址栏中的口令，之后通过 `Authorization: Bearer` 请求数据接口；查询参数口令不会被当作接口凭据。

如果浏览器没有自动打开，复制窗口里打印的地址手动访问。

## 工作区配置

`.lintwiki/config.json` 最小示例：

```json
{
  "sources": "sources",
  "wiki": "wiki",
  "pageMapping": { "strategy": "directory" }
}
```

`pageMapping.strategy` 可取值：

| 值 | 含义 |
|---|---|
| `directory` | 按来源目录结构自动推导页面路径，无需任何前置设置 |
| `frontmatter` | 读来源文件里的 `wiki_page:` 字段；**没有该字段的文件不会被生成** |
| `explicit` | 在配置的 `explicit` 映射表里逐条指定；**没有列出的文件不会被生成** |

代码中的默认策略是 `frontmatter`；上面的最小示例显式选择了 `directory`。
首次导入建议也用 `directory`：它不需要你在每个 Markdown 里补字段，走完向导就能得到页面。
选了 `frontmatter` 却没写 `wiki_page:` 时，预览会把这些来源列在「未映射」里。

默认生成方式是 `local-deterministic`：不联网、不需要 API key、无费用。

## 一次导入很多文件时

默认一次只处理 **200 个页面**（`.lintwiki/config.json` 的 `batch.maxPagesPerBatch`）。
导入的文件更多时，预览顶部会写着「本次只处理前 200 个页面，还有 N 个页面待生成」：
点「应用变更」写完这一批，再点一次「预览变更」就会继续下一批。

本机参考量级（2000 个来源文件、每批 200 页）：每批预览约 2.4–3.0 秒，应用约 9–11 秒，
十来轮写完。想一次做完就把 `batch.maxPagesPerBatch` 调大；但换成远端模型时，
这等于一次性发起一个很长的任务，中途不方便停。

## 日常使用

界面里：

1. 点「预览变更」查看将要修改的页面与区块差异。
2. 确认后点「应用变更」。
3. 在「候选结论」里接受或驳回抽取结果；接受后再次预览并应用，条目才会进入 Wiki。
4. 在「需要裁决的矛盾结论」里选一条为准；其余相反结论会被驳回，裁决后冲突自动关闭。
5. 在顶部搜索框输入中文或英文关键词查找已编译页面。
6. 在「待处理问题」里查看问题，点开后可选：确认、驳回、合并、暂缓、不再提示。

终端用户可用 CLI（可选）：

```bash
pnpm cli preview --root <工作区>
pnpm cli apply --root <工作区>
pnpm cli issues --root <工作区>
pnpm cli extract --source <来源文件> --persist --root <工作区>
pnpm cli claims list --root <工作区>
pnpm cli claims accept --key <claimKey> --root <工作区>
pnpm cli claims reject --key <claimKey> --root <工作区>
pnpm cli conflicts list --root <工作区>
pnpm cli conflicts resolve --conflict <冲突key> --winner <claimKey> --root <工作区>
pnpm cli search <关键词> --root <工作区>
pnpm cli search <关键词> --json --root <工作区>
```

## 使用模型（可选）

在 `config.json` 里切换 provider：

```json
{
  "providers": { "default": "openai", "model": "gpt-4o-mini" }
}
```

- 必须提供对应 provider 的密钥：`OPENAI_API_KEY` / `ANTHROPIC_API_KEY`（Ollama 不需要）。
- 密钥只从环境变量读取，不写进 `config.json`，不会出现在输出、日志、SQLite 或 JSONL 中。
- 远端调用只在日志里显示用量与估算成本，不记录密钥。
- OpenAI / Anthropic 携带密钥时，非 loopback 地址必须使用 HTTPS；`http://127.0.0.1`、`http://localhost` 和 `http://[::1]` 等本机地址可用于本地代理。
- 远端失败会自动回退到本地生成，并在结果里标注回退来源。
- 没有密钥时请保持 `local-deterministic`。
- 远端抽取必须显式授权：`extract --allow-remote`；未授权时请求数为 0。

## 发布前验证

在仓库根目录执行：

```bash
corepack pnpm --filter @lintwiki/web build
corepack pnpm build:portable
corepack pnpm verify:portable
corepack pnpm release:zip      # 生成 dist-release/*.zip 与 SHA256
```

`verify:portable` 会把绿色包复制到系统临时目录，在不使用仓库 `node_modules`、系统 PATH 中 Node/pnpm 的条件下验证：版本、SQLite、Web 资源、preview/apply、中文搜索、幂等预览，以及删除索引后的重建路径。验证完成后临时目录会自动清理。

验证的工作目录路径故意包含中文与空格（如 `…/lintwiki-verify-中文 空格-…`），
因为把绿色包放在「我的 工具」这类目录很常见，路径含空格时最容易暴露参数拼接问题。

## 升级

### 从 0.1 / schema v3 系列升级

旧工作区的 `index.sqlite` 会在首次启动时自动迁移到当前 schema v8：

- v4：新增 `block_provenance`、`claims`；
- v5：为候选结论补充结构化主题、关系和对象字段；
- v6：新增中文逐字搜索所需的 FTS 索引；
- v7：为区块来源记录增加可空回退来源字段；
- v8：为候选结论来源记录增加 `source_path` 并纳入主键。

`adjudications.jsonl`、`sources/`、`wiki/` 不受影响，无需手工操作。

### 从 0.2 升级到 0.3

- 编译器版本升到 `0.3.0-s3`，**旧的预览计划会自动失效**，升级后请重新预览再应用；
- 生成的条目会保留来源里的链接语法（`[[页面]]` / `[文字](url)`），页面互链与断链检查才生效；
- 多区块同时变化时不再写坏页面（旧版会把条目首字符与标记前缀截掉）。

若你曾在旧版看到页面变成「标记损坏」而无法更新，请手动修复那两个区块标记后再预览。

### 从 0.3.1 升级到 0.3.2

- 不新增功能，只收紧路径边界、事务边界与错误信息；schema 仍为 v8，无需迁移；
- 覆盖程序文件即可，`LintWiki-Workspace/` 原样保留；
- 编译器版本未变，已有预览计划不会因应用版本变化而失效。

### 常规升级

1. 关闭 LintWiki 窗口。
2. 用新版本覆盖 `node.exe`、`lintwiki.mjs`、`web/`、两个 `.cmd`。
3. **不要删除 `LintWiki-Workspace/`**，其中 `sources/`、`wiki/`、`.lintwiki/adjudications.jsonl` 是你的数据。

## 已知限制

- 仅 Windows x64；macOS/Linux 未验证。
- 绿色包原始约 82 MB，发布 ZIP 约 31 MB，未做单 exe 打包。
- 发布 ZIP 内的文件名一律用 ASCII（`LintWiki.cmd`、`SelfCheck.cmd`）：
  ZIP 里的中文文件名在不同解压工具下会变成乱码，文件名保持 ASCII 最稳。
- 浏览器自动打开在部分受限环境会失败，此时手动复制地址。
- 服务只监听 `127.0.0.1`，不提供局域网访问。
- 页面详情仍支持通过 pageKey 定位；顶部搜索框可按关键词搜索已编译的 Wiki 页面。
- Claim 裁决记录保存在 `.lintwiki/adjudications.jsonl`；删除 SQLite 后仍可从事件 payload 重建已接受内容。
- `claims --persist` 只写候选索引，不会修改 sources 或 Wiki；接受候选后仍需显式 preview/apply。
- 冲突检测只在候选层（同主题+同关系、结论不同）；页面正文之间的语义冲突未检测。
- 驳回某条候选不会删除来源里的原文，仍会作为来源条目出现在页面中。

- 全文搜索使用本地 SQLite FTS5；只搜索已编译的 Wiki 页面，不上传内容。

- 多个来源可以映射到同一 Wiki 页面（相同的 `wiki_page` 或显式映射）。条目会按来源合并展示并逐条标注出处，不会互相覆盖。

- 搜索结果会在界面中高亮当前关键词；页面详情可打开 sources 目录查看来源文件。
