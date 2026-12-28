# LintWiki 0.3.3 — 易用性与导入扩展版（Windows x64）

本地优先的 Markdown Wiki 编译器。不联网、不需要账号；Markdown 与裁决记录始终保存在工作区中。

> 单人本地预览版，仅 Windows x64。`0.3.3` 在 `0.3.2` 的稳定性基础上补齐新手引导、日常使用效率工具，以及 PDF / 链接图谱 / 搜索增强；**schema 不变，编译器版本 `COMPILER_VERSION` 仍为 `0.3.0-s3`，已有预览计划与旧工作区可直接继续使用。**

## 下载与校验

| 文件 | 说明 |
|---|---|
| `LintWiki-0.3.3-windows-x64.zip` | 解压即用，自带 Node 运行时 |
| `LintWiki-0.3.3-windows-x64.zip.sha256` | SHA256 校验文件 |

```powershell
Get-FileHash .\LintWiki-0.3.3-windows-x64.zip -Algorithm SHA256
Get-Content .\LintWiki-0.3.3-windows-x64.zip.sha256
```

## 从 0.3.2 升级

1. 关闭正在运行的 LintWiki。
2. 解压 `0.3.3` 到新目录（推荐），或覆盖旧版的程序文件（`node.exe`、`lintwiki.mjs`、`web/`、两个 `.cmd`）。
3. 保留原来的 `LintWiki-Workspace/`（`sources/`、`wiki/`、`.lintwiki/adjudications.jsonl`），不要删除。
4. 双击 `LintWiki.cmd` 即可；索引会自动打开，无需手工迁移。

## 新功能速览

- **一键示例闭环**：空工作区首页提供「一键载入示例 Markdown」（3 篇中文笔记，含一篇故意断链），绝不覆盖已有同名文件。
- **「检查来源」只读扫描**：只报告磁盘上新增/修改/删除数量并刷新问题，不再提前吃掉未编译的来源哈希修改；扫描后点「预览变更」不会漏掉改动。
- **左侧页面目录栏 + 问题中文标签**：Wiki 页面按目录分组、支持筛选；问题列表不再显示 `LINK_BROKEN` 等规则代号。
- **撤销上一次应用**：应用前自动快照被覆盖页面；若应用后你又手改过对应页面，会拒绝整体回退，绝不覆盖手改内容。每次应用仅可撤销一次。
- **问题批量处理与键盘快捷键**：支持勾选/全选后批量「确认通过 / 不再提示 / 暂缓」（两次点击确认防误触），支持 `j`/`k` 切换、`x` 勾选、`Enter` 打开。
- **预览 diff 折叠 + 来源跳转**：长改动默认只展开变更行上下文，可一键展开全文；来源条目可点击打开，设置 `LINTWIKI_EDITOR=code` 或 `cursor` 时直接按行定位。
- **诊断面板与链接图谱**：首页底部可查看运行诊断；Wiki 详情页显示「链出 / 反向链接」并支持点击跳转。
- **PDF 导入与可选 MinerU 外部适配**：
  - 「导入 PDF」用内置 JS 提取文字层写入 `sources/imported/*.md`（不自动写 Wiki，仍需预览 → 应用）。
  - 「MinerU 深度导入」只在你本机已自行安装 MinerU CLI 时调用外部命令（`shell: false`，超时 5 分钟，不下载、不内置 AGPL 的 MinerU）。可在 `.lintwiki/config.json` 配置 `pdfParser.mineruCommand`。
- **搜索增强**：英文支持前缀通配兜底，多词无结果时降级 OR，标题命中排在前面并带「标题命中」标签。
- **绿色包出厂验证增强**：`release:zip` 的干净环境测试现在会真实启动打包产物，验证「示例 → 扫描 → 预览 → 应用 → 页面列表 / 图谱 / 搜索」全链路。
- **打开系统窗口加固**：「打开 Wiki / 来源目录」在 `explorer.exe` 返回异常退出码或被安全策略拦截时，会自动回退 PowerShell `Invoke-Item` 与资源管理器 `Shell.Application` 组件；仍失败时界面提供「复制路径」按钮，可一键复制后按 `Win+R` 粘贴打开。
- **启动浏览器加固**：Windows 上优先用 `rundll32 url.dll,FileProtocolHandler` 打开带 token 的地址，避免 `cmd.exe` 二次解析截断 URL；被拦截时依次回退 `explorer.exe` 与 `cmd start`。

## 已知边界（与 0.3.2 相同）

- 仅支持 Windows x64；macOS/Linux 尚未打包验证。
- 面向单人本地使用，仅监听 `127.0.0.1`；不承诺多进程并发写同一工作区。
- 远端模型抽取默认关闭，必须显式授权才会发送内容。
