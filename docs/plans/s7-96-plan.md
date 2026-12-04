# S7.96：问题状态成功后才持久化裁决

## 背景

issue 裁决先 append JSONL、后更新 SQLite。数据库失败时请求失败但 mute 事件已生效，重试可能被已静音状态拒绝，磁盘问题也不可重试。

## 变更

- `apps/server/src/routes.ts:adjudicate` 先 setIssueStatus，再 append 同一事件；状态失败不会产生裁决。
- `apps/server/tests/issue-adjudication-order.test.ts` 通过真实 syncIssues 建问题，故障注入 setIssueStatus，断言 DB_ERROR 传播且 adjudications.jsonl 为空。

## 验证

- 修复前测试收到已落盘事件；修复后零写入。
- 151 个测试文件、691 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
