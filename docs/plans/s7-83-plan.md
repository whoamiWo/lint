# S7.83：裁决历史纳入计划快照

## 背景

preview/apply 的 `inputsHash` 只覆盖编译器、配置和来源文件，而 accepted claim 会改变页面渲染。预览后新增 accept/reject 等裁决，旧计划仍能成功应用并静默遗漏新接受内容。

## 变更

- `packages/core/src/plan/build-plan.ts`：计划输入哈希加入完整有效裁决 JSONL 的规范化摘要；`adjudicationsHash` 使用与业务相同的解析器。
- `packages/core/src/apply/apply-plan.ts`：写文件前的 TOCTOU 校验和收口索引哈希使用同一裁决摘要。裁决变化时 `PLAN_STALE`，零 Markdown 写入。
- `apps/cli/tests/apply.test.ts`：preview 后追加真实 accept 事件，apply 必须失败且不创建 Wiki 文件。

## 验证

- 修复前旧计划 apply 退出码 0 并写入页面；修复后退出码 2、计划失效且零写入。
- apply/claim 相关 3 文件 15 测试通过；typecheck、依赖边界、测试可达性、149 文件/672 测试、Web build、build-portable、verify-portable 全绿。
