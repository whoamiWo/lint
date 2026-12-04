# S7.99：重建索引清理孤立候选结论

## 背景

repairIndex 删除磁盘已不存在的 sources，但 claims 表候选结论仍指向被删 sourcePath。Claims API 与冲突检测继续展示失去证据的结论。

## 变更

- repairIndex 完成磁盘扫描后，对 `blockKey === 'claims'` 且 sourcePath 不在本次来源集合中的记录调用既有 `replaceClaimsForSource(..., [])`。
- 仅清理候选结论，不碰 entries 页面条目及已接受裁决。

## 验证

- 回归：孤立 orphan 候选在重建前存在，重建后 listAllClaims 为空。
- 151 个测试文件、694 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
