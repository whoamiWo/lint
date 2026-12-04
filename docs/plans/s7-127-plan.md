# S7.127：repairIndex 单页事务

## 背景

索引重建先更新页面，再收敛区块和结论。中途失败会留下新页面配旧区块，搜索、裁决与状态视图互相矛盾。

## 变更

- 单页全部派生数据写入置于 StorePort.transaction。
- NodeSqliteDatabase 暴露 inTransaction；SqliteStore #atomic 在外层事务存在时加入，否则独立开启。
- 仅将 repairIndex 使用的 reconcileBlocks/upsertClaims 接入该边界，避免无关改动。
- 回归故障 upsertBlock，断言旧 page/block hash 保留。

## 验证

- 修复前页面 hash 已更新、区块失败；修复后相关 4 文件 12 测试和类型检查通过。
- 154 个测试文件、721 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
