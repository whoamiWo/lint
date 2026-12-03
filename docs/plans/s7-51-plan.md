# S7.51：裁决身份迁移与候选操作防重

## 背景

claimKey 迁移为不含行号的稳定键后，历史 accept 与当前 reject 可以落在两个不同键上。折叠器若不认识二者关系，会同时保留接受与驳回，导致同一结论重复出现或消失。

## 本轮修复

1. `AdjudicationEvent` 增加 `legacyTargetKeys`，由新事件明确列出同一结论的旧键。
2. `foldClaimDecisions` 以事件顺序处理别名：后续稳定键事件使旧键终态失效，不再并存。
3. CLI、Server 的单条和矛盾裁决均通过 `claimKeyCandidates` 写入旧键；冲突胜方和败方都传递别名，保持两端行为一致。
4. ClaimPanel 忙碌时禁用接受/驳回，App 传入 busy，避免连点重复请求。

## 设计边界

不按“同文本、同来源”猜测身份，因为那可能误并不同主谓宾。只有调用端根据实际 claim 记录计算的旧键才进入事件。冲突 fingerprint 的身份升级需要单独的跨模块设计，不在本轮擅自改动。

Web 并发 refresh 的响应序号保护仍待处理：它涉及多个请求与 React 生命周期，且当前环境没有 DOM 测试依赖；本轮未用伪 DOM 测试冒充浏览器验证。

## 验证

- 新测试：旧键 accept、稳定键 reject 后 accepted 为空；稳定键在 rejectedKeys 中。
- 正向：adjudication 与 identity 测试通过。
- 反向：stash core/CLI/server 实现、保留测试，identity 测试复红。
- `corepack pnpm typecheck`：通过。
- `corepack pnpm check`：132 文件、636 测试通过。
- Web build、build-portable、verify-portable：通过。
