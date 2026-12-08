# S7.160：多来源抽取各自保留 provenance

## 问题

同页面的多个来源分别保存 claims，但 block_provenance 仅以 (pageKey, blockKey) 为主键；最后来源覆盖前者的模型、降级来源与成本，无法追踪每条结论的真实生成过程。

## 变更

- 已实现：schema v8 为 claims provenance 增加 source_path 并纳入主键；普通区块仍保持每区块一条。
- 已实现：写入与读取携带可选 sourcePath，既有页面/区块清理按 pageKey/blockKey 覆盖全部来源。
- 已补回归：同页两个来源的 provenance 均保留，互不影响。

## 验证

- claims/provenance/migration 定向 20 tests；全量 158 files / 751 tests；typecheck 通过。
- 同步 FTS 迁移夹具的 schema 版本断言；全批无效抽取保留原失败信号，不宣称已成功保存。

## 不做项

- 不虚构旧聚合 provenance 的来源；迁移为 NULL，下一次来源抽取后细化。
