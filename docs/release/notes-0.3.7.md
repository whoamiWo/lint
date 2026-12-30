# LintWiki 0.3.7 — 静态导出与 Obsidian 导入修复版（Windows x64）

本地优先的 Markdown Wiki 编译器。不联网、不需要账号；Markdown 与裁决记录始终保存在工作区中。

> 单人本地预览版，仅 Windows x64。`0.3.7` 是 `0.3.6` 之上的补丁修复版：**schema 不变，编译器版本 `COMPILER_VERSION` 仍为 `0.3.0-s3`，旧工作区可直接继续使用。** 使用了 0.3.6 的「导出静态站点」或「导入 Obsidian 目录」的用户建议升级。

## 下载与校验

| 文件 | 说明 |
|---|---|
| `LintWiki-0.3.7-windows-x64.zip` | 解压即用，自带 Node 运行时 |
| `LintWiki-0.3.7-windows-x64.zip.sha256` | SHA256 校验文件 |

```powershell
Get-FileHash .\LintWiki-0.3.7-windows-x64.zip -Algorithm SHA256
Get-Content .\LintWiki-0.3.7-windows-x64.zip.sha256
```

## 从 0.3.6 升级

1. 关闭正在运行的 LintWiki。
2. 解压 `0.3.7` 到新目录（推荐），或覆盖旧版的程序文件（`node.exe`、`lintwiki.mjs`、`web/`、两个 `.cmd`）。
3. 保留原来的 `LintWiki-Workspace/`（`sources/`、`wiki/`、`.lintwiki/adjudications.jsonl`），不要删除。
4. 双击 `LintWiki.cmd` 即可。

## 修复内容

- **静态导出重名覆盖**：修复页面 `index` 覆盖目录首页 `index.html`、以及 `a/b` 与 `a-b` 映射成同名 HTML 互相覆盖的问题；现在自动分配不重复的文件名，所有链接指向各自正确页面。
- **导出目录残留旧页面**：删除或改名 Wiki 页面后重新导出，会自动清理 `export/` 下对应的旧 HTML（不动用户自己放进 `export/` 的其他文件）。
- **导出内链在子目录下失效**：`[[短名]]` 现在能正确匹配子目录下的同名页面（与界面内点击规则一致），`./邻页.md`、`../上级.md` 等相对链接也会按当前页面所在目录解析。
- **Obsidian 标签与跨库同名**：支持多行 YAML 块列表形式的 `tags`（`tags:\n  - 项目`），不再静默丢失标签；不同 Vault 里路径相同的笔记按「Vault 名 + 相对路径」区分，不会互相覆盖副本。
- **深色模式局部看不清**：修复新手引导卡片半透明底、问题证据块半透明底、列表悬停背景这三处导致浅色字配浅底的样式问题。

## 已知边界（与 0.3.6 相同）

- 仅支持 Windows x64；macOS/Linux 尚未打包验证。
- 面向单人本地使用，仅监听 `127.0.0.1`；不承诺多进程并发写同一工作区。
- 来源变更自动检测基于轻量轮询（约 20 秒间隔或切回窗口时），不监听子目录外文件。
- Obsidian 导入只复制文本与内链，不搬运 Vault 里的图片/附件原文件；嵌入图片以文字说明提示回原 Vault 查看。
- 远端模型抽取默认关闭，必须显式授权才会发送内容。
