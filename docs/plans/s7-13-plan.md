# S7.13 计划：审计收口与残余风险收敛

状态：已完成第一轮

## 目标

对 `s7-audit-hardening-plan.md` 中的 P0/P1/P2 做逐项核对，把"已修复"从声明变成可执行证据，并收敛仍开放的三项 P2。

## 已收敛的残余风险

| 编号 | 问题 | 处理 |
|---|---|---|
| P2-8 | JSONL 多进程追加无锁 | `append.ts` 用 `wx` 独占创建锁文件，超时 10s；50 并发写入测试 |
| P2-9 | SQLite 迁移异常路径覆盖不足 | 新增跨版本迁移、损坏文件、负数版本测试 |
| P1-4 | 口令可能在响应头外泄 | 所有 JSON 响应统一 `referrer-policy: no-referrer`；新增口令安全测试 |

## P1-4 细节

- 查询参数 `?token=` 不再被当作认证凭据（只接受 `Authorization: Bearer`）。
- 401 响应体不含口令或提交的错误凭据。
- Web 启动后立即 `history.replaceState` 清除地址栏，不写 localStorage。
- 静态资源与 JSON 响应都带 `referrer-policy: no-referrer`。

## 验收

1. JSONL 50 并发追加不丢行、不留锁文件、末行完整。
2. SQLite 从 v0/v3 均可迁移到 v4，损坏文件报错不静默覆盖。
3. 查询参数口令返回 401；响应头 `no-referrer`；响应体不含口令。
4. `pnpm check` 全绿，S0–S7.12 不回归。
5. 绿色包重新构建并自检通过。

## 结果

- **142 模块 / 507 依赖，0 违规**。
- **50 文件 / 276 测试全绿**。
- Web build 通过；绿色包自检通过。
- 绿色包实测输出 0 条 `ExperimentalWarning`。
