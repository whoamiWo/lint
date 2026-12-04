# S7.137：来源记录数值校验

## 背景

asSource 直接 Number(size/mtime_ms)，损坏索引可产生负数或 NaN，干扰变更判定与 UI，而不是明确报告索引异常。

## 变更

- size 必须非负 safe integer，mtimeMs 必须非负有限数。
- 非法记录抛 DB_ERROR，附来源路径。
- 用 DatabaseSync 篡改真实 SQLite，重开后验证 listSources 拒绝。

## 验证

- 修复前 size=-1 正常返回；修复后存储路径 5 测试和类型检查通过。
- 全量验证待执行。
