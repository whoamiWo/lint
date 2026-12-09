# S7.161：删除来源时同步清理其 provenance

## 问题

repairIndex 删除消失来源的 claims，却遗漏 v8 按来源保存的 provenance，留下与现存内容不符的生成记录。

## 变更

- 已实现：存储接口按 pageKey/blockKey/sourcePath 删除，并按真实来源集合收敛来源追踪。
- 已实现：repairIndex 在现有重建事务内与来源 claims 同步清理。
- 已补回归：删除 a.md 后仅 b.md 的来源记录保留。

## 验证

- 修复前红测：expected [ 'a.md', 'b.md' ] to deeply equal [ 'b.md' ]。
- 定向 16 tests；typecheck 通过。

## 不做项

- 不删除普通区块或无法归属的历史 provenance。
