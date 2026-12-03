# S7.68：问题记录行号边界

## 背景

结论来源行号已有存储层校验，但问题记录仍接受负数和非法数字。损坏数据库会把无效行号直接交给 Web，导致定位行为不可靠。

## 变更

- `packages/storage/src/store.ts:asIssue` 要求行号为安全整数且至少为 1。
- 非法记录统一抛 `DB_ERROR`，附 issueId 和原因。
- `packages/storage/tests/issue-line-s768.test.ts` 用公开同步接口写入负数行号并验证读取失败。

## 验证

- 修复前：负数行号原样返回。
- 修复后：`DB_ERROR`；移除修复、保留测试再次失败，恢复后通过。
- typecheck、143 文件/650 测试、Web build、build-portable、verify-portable 全绿。
- 搜索 OR 字面量探测已证实无需修改；未改变合法问题记录行为。
