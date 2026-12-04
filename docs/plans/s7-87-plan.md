# S7.87：单页搜索索引事务

## 背景

`indexPageText` 先 DELETE 旧 FTS 行再 INSERT 新行，两步独立自动提交。INSERT 失败时旧搜索内容已丢失，接口报错却留下索引缺页。

## 变更

- `packages/storage/src/store.ts`：单页 FTS 删除和插入包入事务，失败回滚。
- `packages/storage/tests/atomic-s752.test.ts`：以同名普通表和 INSERT trigger 模拟 FTS 故障，确认旧 raw 保留。

## 验证

- 修复前新行插入失败后旧行为 undefined；修复后旧行仍为 old。
- 存储原子性测试 6/6 通过；全量验证待执行。
