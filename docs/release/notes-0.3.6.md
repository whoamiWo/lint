# LintWiki 0.3.6 — 离线导出、深色模式与 Obsidian 导入（Windows x64）

本地优先的 Markdown Wiki 编译器。不联网、不需要账号；Markdown 与裁决记录始终保存在工作区中。

> 单人本地预览版，仅 Windows x64。`0.3.6` 在 `0.3.5` 之上新增三项能力：**schema 不变，编译器版本 `COMPILER_VERSION` 仍为 `0.3.0-s3`，旧工作区可直接继续使用。**

## 下载与校验

| 文件 | 说明 |
|---|---|
| `LintWiki-0.3.6-windows-x64.zip` | 解压即用，自带 Node 运行时 |
| `LintWiki-0.3.6-windows-x64.zip.sha256` | SHA256 校验文件 |

```powershell
Get-FileHash .\LintWiki-0.3.6-windows-x64.zip -Algorithm SHA256
Get-Content .\LintWiki-0.3.6-windows-x64.zip.sha256
```

## 从 0.3.5 升级

1. 关闭正在运行的 LintWiki。
2. 解压 `0.3.6` 到新目录（推荐），或覆盖旧版的程序文件（`node.exe`、`lintwiki.mjs`、`web/`、两个 `.cmd`）。
3. 保留原来的 `LintWiki-Workspace/`（`sources/`、`wiki/`、`.lintwiki/adjudications.jsonl`），不要删除。
4. 双击 `LintWiki.cmd` 即可。

## 新功能与改进

- **一键导出离线 HTML 静态站点**：点击右上角「导出静态站点」，会把当前 `wiki/` 下的全部页面渲染为纯离线 HTML 写入工作区 `export/` 目录（`index.html` 为索引页），并支持一键打开导出目录。页面内 `[[内部链接]]` 自动改写为对应 HTML 文件；不写入原始 HTML 注释，带严格 CSP，可直接双击离线阅读。导出不会改动 `sources/` 或 `wiki/`，也不触发来源变更提示。
- **深色模式**：右上角新增「深色模式 / 浅色模式」切换；首次打开默认跟随系统深浅色偏好，手动切换后记在浏览器本地（不写入工作区文件）。
- **只读导入 Obsidian 目录**：点击右上角「导入 Obsidian 目录」选择本地 Vault 目录，只读取 `.md` 文件（跳过 `.obsidian` 与 `.trash`），**绝不修改原 Vault 的任何文件**。笔记经清洗后复制到 `sources/imported/obsidian/`：保留 `tags` 与 `[[内链]]`，将 `![[嵌入]]` 转为可读说明以避免断链；同名手写文件绝不覆盖，同来源笔记重复导入会更新对应副本。导入后照常点「应用变更」编译进 Wiki。

## 已知边界（与 0.3.5 相同）

- 仅支持 Windows x64；macOS/Linux 尚未打包验证。
- 面向单人本地使用，仅监听 `127.0.0.1`；不承诺多进程并发写同一工作区。
- 来源变更自动检测基于轻量轮询（约 20 秒间隔或切回窗口时），不监听子目录外文件。
- Obsidian 导入只复制文本与内链，不搬运 Vault 里的图片/附件原文件；嵌入图片以文字说明提示回原 Vault 查看。
- 远端模型抽取默认关闭，必须显式授权才会发送内容。
