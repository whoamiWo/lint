# S7.95：恢复清理限定当前 journal 文件

## 背景

doctor 与 Web recover 清理整个 Wiki 的临时文件。另一个 apply 正在写入时其尚未 rename 的临时文件也被删除，可能破坏并发操作或导致数据丢失。

## 变更

- `cleanupTempFiles(root, wikiDir, relativePaths?)` 支持按 journal 文件筛选；省略参数保持原有通用清理能力。
- CLI doctor、Web recover 只传当前已判定 recoverable 的 journal 文件列表。
- 测试覆盖当前 a.md 清理、其他 topics/b.md 写入中临时文件保留。

## 验证

- 150 个测试文件、690 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
