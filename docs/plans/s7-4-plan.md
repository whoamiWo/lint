# S7.4 可靠性与安全收口

状态：已完成（第一轮加固）

## 已完成

### Recovery Journal

- apply 在文件写入前创建 `.lintwiki/recovery/run-<id>.json`。
- 记录 plan、文件 before/after hash、逐文件写入状态。
- 正常完成后标记 `completed`。
- 写入/索引阶段异常时标记 `failed_recoverable`。
- journal 使用原子 JSON 写入。
- 新增 6 个 journal 单元测试。

### 远端模型授权

- 远端 provider 默认禁止发送。
- 未传 `--allow-remote` 时：
  - HTTP 请求数为 0；
  - 显示 provider/model；
  - 显示文件数量和 token 估算；
  - 返回授权提示。
- 传 `--allow-remote` 后才允许调用。
- local-deterministic 不需要授权。

### Token 收口

- Web 从 `?token=` 读取一次性 token。
- 读取后使用 `history.replaceState` 移除地址栏 token。
- 不写 localStorage。
- 静态资源响应增加 `Cache-Control: no-store` 与 `Referrer-Policy: no-referrer`。

### 服务停止

- serve 增加 SIGINT/SIGTERM shutdown handler。
- 关闭 HTTP server 和 workspace SQLite。
- 输出安全停止状态。
- 测试环境可通过 `installSignalHandlers: false` 隔离信号监听。

## 验证结果

- `pnpm check`：**111 模块 / 336 依赖，0 违规，33 文件 / 205 测试全绿**。
- Web build：通过。
- 真实 apply：生成 `recovery/run-*.json`，状态为 `completed`。
- 远端未授权 extract：零请求并输出授权说明。

## 仍待后续

- failed_recoverable journal 的自动 doctor/继续/回滚命令。
- JSONL 多进程文件锁。
- Windows 干净控制台的 Ctrl+C 真实验收。
- 单 exe 与跨平台打包。
