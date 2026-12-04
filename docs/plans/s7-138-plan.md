# S7.138：provenance 数值边界

## 背景

provenance 的 token 与成本直接 Number 转换，负数、非整数或非有限值会进入 UI，掩盖损坏索引并破坏成本汇总可信度。

## 变更

- input/output tokens 必须非负 safe integer。
- estimatedCostUsd 必须非负有限数。
- 非法记录抛 DB_ERROR，附 pageKey。
- 回归写入 inputTokens=-1 后读取拒绝。

## 验证

- 修复前负 token 正常返回；修复后存储路径 6 测试和类型检查通过。
- 154 个测试文件、726 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
