# S7.170：冲突胜方携带自身 legacy alias

## 问题

applyConflictDecision 从 options 而不是 winner 读取 legacyTargetKeys，Web/CLI 的胜方旧键不会写入 accept 事件，新旧身份无法折叠。

## 变更

- 已实现：accept 事件使用 winner.legacyTargetKeys。
- 已补回归：历史旧键 accept 与冲突胜方折叠后仅稳定键一条。

## 验证

- 修复前红测：expected undefined to deeply equal [ 'old' ]。
- 定向14 tests通过。

## 不做项

- 不改裁决事件格式或旧 accept 迁移规则。
