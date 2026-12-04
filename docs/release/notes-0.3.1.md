# LintWiki 0.3.1 — Windows x64 修复版

本地优先的 Markdown Wiki 编译器。不联网、不需要账号、不需要数据库服务；Markdown 与裁决记录始终保存在工作区中。

> 单人本地预览版，仅 Windows x64。`0.3.1` 保留 `0.3.0` 的功能与编译器版本，集中修复裁决、恢复和索引一致性问题。

## 下载

| 文件 | 说明 |
|---|---|
| `LintWiki-0.3.1-windows-x64.zip` | 31.3 MB，解压即用，自带 Node 运行时 |
| `LintWiki-0.3.1-windows-x64.zip.sha256` | SHA256 校验文件 |

最终 SHA256：

```text
5fdec880bdbd95d196cc09a0b2c68df418a8d9bb964d87d0a7aa24a4a7ea9f4b
```

也可使用同目录 `.sha256` 文件核对：

```powershell
Get-FileHash .\LintWiki-0.3.1-windows-x64.zip -Algorithm SHA256
Get-Content .\LintWiki-0.3.1-windows-x64.zip.sha256
```

## 从 0.3.0 升级

1. 关闭正在运行的 LintWiki。
2. 解压 `0.3.1` 到新目录，或覆盖旧版本的程序文件。
3. 保留原来的 `LintWiki-Workspace/`，不要删除 `sources/`、`wiki/` 或 `.lintwiki/adjudications.jsonl`。
4. 双击 `LintWiki.cmd`，在应用变更前重新生成预览。

本版不提升编译器版本，已有计划不会因应用版本号从 `0.3.0` 升到 `0.3.1` 而仅因此失效。正常工作区无需手工迁移；如果上一版曾发生中断，先运行恢复功能。

## 本版修复

### 裁决记录与锁

- issue 裁决写入日志失败时恢复原状态，可修复故障后重试，不再出现界面状态与日志永久分裂。
- 裁决事件按事件 ID 幂等追加，失败补偿不会重复写同一事件。
- 陈旧裁决锁通过原子接管处理，降低等待进程误删新锁、两个进程同时写入的风险。
- 严格校验 claim、冲突和旧键别名；拒绝空白键、非法行号、损坏载荷和越界来源路径。

### 索引与问题一致性

- 单页 lint 的新问题同步和已消失问题收口在同一 SQLite 事务中完成，中途失败不会留下新旧混合状态。
- 从 SQLite 读取 claim 时校验来源路径，损坏索引不会把越界路径传入裁决流程。
- 所有 claim 证据均检查路径；当前来源的行号和引用逐条核对，保留合法多来源证据。

## 验证情况

```text
架构约束       271 模块 / 1090 依赖 → 0 违规
单元/集成      152 文件 / 712 测试 → 全绿
测试可达性     90 / 90 源文件
类型检查       通过
Web 构建       通过
便携包验证     通过
```

便携包验证覆盖：真实 `LintWiki.cmd` 入口、无系统 Node 启动、SQLite 与界面资源、预览/应用、中文搜索、二次预览幂等、删除索引后重建、编码路径穿越拦截。

## 数据位置

```text
LintWiki-Workspace/
  sources/                         原始 Markdown
  wiki/                            生成的 Wiki
  .lintwiki/config.json            工作区配置
  .lintwiki/adjudications.jsonl     裁决历史
  .lintwiki/index.sqlite           可重建索引
```

## 已知限制

- 仅 Windows x64；macOS/Linux 尚未验证。
- 面向单人本地使用，不承诺多进程并发写入同一工作区。
- 仅监听 `127.0.0.1`，不提供局域网访问。
- 远端模型抽取默认关闭，必须显式授权。
- 尚未在全新、无开发工具的 Windows 虚拟机中完成独立人工验收；若遇启动问题，请保留窗口输出。
