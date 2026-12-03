# S7.58：搜索索引错误诊断

## 修复

SQLite 查询失败现在由 `searchPages` 映射为 `DB_ERROR`，并提供运行 `lintwiki doctor --repair-index` 的提示。此前原生异常可能绕过 CLI/server 的错误契约。

## 验证

- 关闭底层存储后查询：修复前原生异常，修复后 DB_ERROR；移除修复复红。
- typecheck、138 文件/647 测试、Web build、build-portable、verify-portable 全绿。

## 复核未采纳项

snippet 与前端 HighlightText 均已将查询和正文转小写后匹配，因此不存在大小写高亮缺失。另一个 reviewer 报告的相关判断未采纳；core/storage reviewer 超时。
