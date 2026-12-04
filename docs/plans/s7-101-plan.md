# S7.101：preview 拒绝来源和现有 Wiki 越界链接

## 背景

buildPlan 读取扫描来源与已索引 Wiki 文件时没有 realpath 检查，S7.100 的修复尚未覆盖 preview。

## 变更

- enriched sources 读取前检查 `isRealPathWithin(sourcesDir, sourcePath)`。
- `readIfExists(path, wikiDir)` 对现有 Wiki 文件也检查真实路径。
- 回归注入 sources/leak.md 真实 symlink，断言 buildPlan CONFIG_INVALID。

## 验证

- 修复前可读取站外来源；修复后拒绝。
- 151 个测试文件、696 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
