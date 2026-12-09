# S7.154：索引重建整体原子化

## 问题

repairIndex 对 sources 和每个 page 分别提交；中途失败时已完成页面和来源保留新状态，失败页保留旧状态，FTS 未重建，造成派生索引互相不一致。

## 变更

- 已实现：整个 repair 使用共享事务，嵌套单页事务复用而不提前提交，全部成功才提交。
- 已补回归：第二页 upsertPage 失败时，第一页和来源均保持不变。

## 验证

- 定向 15 tests；全量 158 个文件，745 tests；typecheck 通过。

## 不做项

- 不把 Markdown 写入并入 SQLite 事务；Markdown 只读。
