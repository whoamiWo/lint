# LintWiki 0.3.8 — 交互细节打磨与发布自检增强版（Windows x64）

本地优先的 Markdown Wiki 编译器。不联网、不需要账号；Markdown 与裁决记录始终保存在工作区中。

> 单人本地预览版，仅 Windows x64。`0.3.8` 是 `0.3.7` 之上的小版本更新：**schema 不变，编译器版本 `COMPILER_VERSION` 仍为 `0.3.0-s3`，旧工作区可直接继续使用。**

## 下载与校验

| 文件 | 说明 |
|---|---|
| `LintWiki-0.3.8-windows-x64.zip` | 解压即用，自带 Node 运行时 |
| `LintWiki-0.3.8-windows-x64.zip.sha256` | SHA256 校验文件 |

```powershell
Get-FileHash .\LintWiki-0.3.8-windows-x64.zip -Algorithm SHA256
Get-Content .\LintWiki-0.3.8-windows-x64.zip.sha256
```

## 从旧版升级

1. 关闭正在运行的 LintWiki。
2. 解压 `0.3.8` 到新目录（推荐），或覆盖旧版的程序文件（`node.exe`、`lintwiki.mjs`、`web/`、两个 `.cmd`）。
3. 保留原来的 `LintWiki-Workspace/`（`sources/`、`wiki/`、`.lintwiki/adjudications.jsonl`），不要删除。
4. 双击 `LintWiki.cmd` 即可。

## 更新内容

- **深色模式首屏不再闪白**：在界面渲染前先同步读取本地保存的主题（或跟随系统深色偏好），打开页面直接进入正确配色；隐私模式禁用存储时也能正常回退。
- **来源片段抽屉更好用**：查看来源原文片段时按 `Esc` 即可关闭抽屉；切换到其他 Wiki 页面时自动收起，不遮挡正文。
- **避免误把取消勾选的页面也写进去**：顶部「应用变更」按钮悬停时明确提示会应用全部变更；需要逐页挑选时请用预览列表内的勾选框和「应用变更（N 页）」按钮。
- **发版自检更严格**：绿色包在干净环境（无系统 Node、无仓库依赖、中文带空格路径）下的自动化验证，新增覆盖来源片段读取、Obsidian 只读导入与静态导出 HTML 的真实 HTTP 闭环，并保证清理过期导出文件后 `export/index.html` 完整可用。

## 已知边界（与 0.3.7 相同）

- 仅支持 Windows x64；macOS/Linux 尚未打包验证。
- 面向单人本地使用，仅监听 `127.0.0.1`；不承诺多进程并发写同一工作区。
- 来源变更自动检测基于轻量轮询（约 20 秒间隔或切回窗口时），不监听子目录外文件。
- Obsidian 导入只复制文本与内链，不搬运 Vault 里的图片/附件原文件；嵌入图片以文字说明提示回原 Vault 查看。
- 远端模型抽取默认关闭，必须显式授权才会发送内容。
