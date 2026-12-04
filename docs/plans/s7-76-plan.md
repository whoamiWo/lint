# S7.76：页面索引路径边界

## 背景

`asSource` 已拒绝不安全路径，但 `asPage` 仍原样返回绝对路径或 `..`。损坏索引被 build/apply 拼入 Wiki 根目录后会读取外部文件，并可能把内容写入搜索索引。

## 变更

- `packages/storage/src/store.ts`：来源与页面记录共用持久化相对路径校验，非法页面路径统一返回 `DB_ERROR`。
- `packages/storage/tests/page-path-s776.test.ts`：通过公开写入接口后篡改 SQLite，覆盖 `../`、绝对路径和反斜杠穿越。

## 验证

- 修复前 `getPage` 原样返回 `../outside.md`；修复后抛出 `DB_ERROR`。
- 路径测试 2/2 通过；typecheck、依赖边界、测试可达性、146 文件/660 测试、Web build、build-portable、verify-portable 全绿。
