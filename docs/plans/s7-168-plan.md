# S7.168：保留来源移除标记的 claims 索引

## 问题

S7.165 的“已接受 · 来源已移除”不符合共享 source-ref 语法，repairIndex 丢弃仍在页面的已接受结论。

## 变更

- 已实现：source-ref 解析接受可选来源移除标记。
- 已补回归：保留项在 apply 后仍在 claims，repairIndex 后仍保留。

## 验证

- 修复前红测：repairIndex 后 expected false to be true。
- 定向1 test通过。

## 不做项

- 不修改 claimKey 或人工接受语义。
