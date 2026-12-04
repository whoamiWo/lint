# S7.126：历史切片单页索引事务

## 背景

applySlice 逐条写 pages/blocks/sources。区块更新失败会留下已更新页面和未完成来源映射，二次运行可能错误判定无变更。

## 变更

- StorePort 提供可选事务函数；SqliteStore 转发 NodeSqliteDatabase.transaction。
- applySlice 单页所有索引写入放入同一事务；不支持事务的 mock 保留顺序执行。
- 故障代理令 upsertBlock 失败，断言页面/区块/来源均无残留。

## 验证

- 修复前 upsertPage 已提交，回归可看到半更新；修复后相关 7 测试和类型检查通过。
- 153 个测试文件、720 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
