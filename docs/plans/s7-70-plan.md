# S7.70：来源索引路径边界

## 背景

来源索引读取时未验证 path。损坏索引可返回绝对路径或含 `..` 的路径，破坏来源记录必须是工作区内相对路径的契约。

## 变更

- `packages/storage/src/store.ts:asSource` 拒绝空路径、POSIX/Windows 绝对路径、盘符路径和 `..` 路径段。
- 非法记录返回 `DB_ERROR`，附 sourcePath 和原因。
- `packages/storage/tests/source-path-s770.test.ts` 用公开 upsert/list 接口复现绝对路径泄漏。

## 验证

- 修复前 `/outside.md` 原样返回；修复后 `DB_ERROR`。
- 移除修复、保留测试再次失败，恢复后通过。
- typecheck、145 文件/652 测试、Web build、build-portable、verify-portable 全绿。
- 正常目录映射、来源重建和便携版工作流均保持通过。
