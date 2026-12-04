# S7.119：搜索结果路径校验

## 背景

页面与 claim 读取已校验持久化路径，但 searchPages 直接 String(row.path)，损坏索引的越界路径仍可经搜索 API 返回。

## 变更

- 搜索结果 path 复用 persistedRelativePath，拒绝绝对路径、盘符与 ..。
- 回归构造可命中的越界页面记录，断言 DB_ERROR。

## 验证

- 修复前返回 ../outside.md；修复后相关 4 测试通过。
- 152 个测试文件、713 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
