# ADR-005：Windows 绿色免安装包

- 状态：已接受（已取代早期单 EXE 方案）

## 决策

P0 面向 Windows x64 普通用户，交付包含应用与 Node runtime 的绿色 ZIP。用户解压后双击 `LintWiki.cmd` 启动本地服务并打开浏览器 UI，不要求预装 Node/pnpm/Git/Obsidian。

默认工作区为程序同级的 `LintWiki-Workspace/`，首启可改。该目录包括 sources、Wiki、`.lintwiki/` 元数据；用户关闭进程后，Markdown Wiki 仍可由 Obsidian 直接打开。

S2 曾验证单文件打包；最终采用绿色免安装 ZIP（内含 app 与 Node runtime），不将单 EXE 或要求用户安装 Node 作为交付前提。

## 理由

1. 仅提供 CLI 会把安装 Node、pnpm、配置环境变量、启动服务器的门槛转嫁给普通用户。
2. 本地 Web UI 可提供目录选择、预览、进度和人话错误；便携包能把 UI、服务、运行时作为一个产品交付。
3. 工作区与可执行文件相邻，易备份、迁移，也便于用户找到 Markdown 真源。

## 后果

- 必须在 S2 提前验证文件系统访问、`node:sqlite`、Vite 静态资源与端口启动的打包路径。
- 首次启动需要端口占用处理、一次性 token、自动打开浏览器；提供 `--no-open` 供高级用户。
- P0 仅承诺 Windows x64；macOS/Linux 待发布后扩展。
- 打包后的启动器须提供 `--self-check`，可检查运行时、SQLite、静态资源和目录权限。
- 应用默认仅绑定 `127.0.0.1`，不暴露局域网或公网。

## 验收

在未安装 Node/pnpm/Git 的干净 Windows x64 虚机上：双击启动 → 浏览器打开 UI → 选择 Markdown 来源 → 预览并应用编译 → 关闭应用 → Obsidian 可直接打开 Wiki。全程无终端操作。
