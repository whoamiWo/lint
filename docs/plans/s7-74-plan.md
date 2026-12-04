# S7.74：恢复记录结构校验

## 背景

`listJournalFiles` 只做 `JSON.parse`，合法 JSON 缺少 `files` 时会让 doctor 总览访问 `.length` 崩溃，其他有效待恢复记录也无法列出。

## 变更

- `packages/core/src/recovery/journal.ts`：列表复用 `readJournal` 的结构校验；补验 `startedAt` 与 `updatedAt`，排序不再接受缺失时间。
- `apps/cli/tests/doctor.test.ts`：损坏记录与有效待恢复记录并存时，总览仍返回 0 且仅列出有效记录。

## 验证

- 修复前回归测试退出码为 2（TypeError 被 CLI 错误边界捕获）；修复后为 0。
- doctor 与 journal 测试 14/14 通过；typecheck、依赖边界、测试可达性、145 文件/657 测试、Web build、build-portable、verify-portable 全绿。
