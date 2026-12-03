# S7.67：超限 HTTP 请求提前拒绝

## 背景

API 仅在读取流后检查 1 MiB 请求体上限。客户端已经声明超限 Content-Length 时仍进入工作区 API，导致不必要处理；无工作区测试桩上表现为 500，而非明确 413。

## 变更

- `apps/server/src/app.ts` 复用现有 `MAX_BODY_BYTES`，在调用 `readBody` 前检查有限且超限的 Content-Length。
- 超限返回 `PAYLOAD_TOO_LARGE` 及既有中文提示，不进入 API。
- 缺失、非数字或负数声明不预检，流式上限仍为最终防线。
- `apps/server/tests/content-length-s767.test.ts` 验证超限声明返回 413。

## 验证

- 修复前测试：预期 413，实际 500。
- 修复后通过；临时移除生产修复并保留测试再次失败，恢复后通过。
- typecheck、142 文件/649 测试、Web build、build-portable、verify-portable 全绿。
- 无依赖变化，无认证或路由行为变化。
