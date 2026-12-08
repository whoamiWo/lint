# S7.157：持久化降级来源

## 问题

远端抽取降级后 provenance.fallbackFrom 在 LLM 结果中存在，但 persistNormalizedClaims 和 SQLite block_provenance 均丢弃该字段，后续无法判断页面内容来自降级。

## 变更

- 已实现：BlockProvenanceRecord 增加可选 fallbackFrom，schema v7 增加可空列，写入与读取保留该值。
- 已补回归：持久化远端降级后读回 fallbackFrom；既有 v3 迁移测试覆盖历史数据保留。

## 验证

- 修复前：expected undefined to be 'openai'。
- provenance 与 migration 定向 14 tests；typecheck 通过。

## 不做项

- 不推断历史行是否降级，不将未知历史标为远端结果。
