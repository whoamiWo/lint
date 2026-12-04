# S7.118：SQLite claim 来源路径校验

## 背景

来源和页面记录已拒绝越界路径，但 asClaim 仍直接 String(source_path)。损坏或旧索引中的 ../outside.md 会进入 claims API 和裁决事件。

## 变更

- persistedRelativePath 增加结论记录类型。
- asClaim 复用相同校验，拒绝绝对路径、盘符及 .. 段。
- 回归插入越界 claim，断言 listAllClaims 返回 DB_ERROR 而非危险记录。

## 验证

- 修复前越界 claim 正常返回；修复后相关 2 文件 4 测试通过。
- 152 个测试文件、712 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
