# S7.106：defer 不误驳回 claim 别名

## 背景

折叠 claim 裁决时，旧别名只要看到更新事件就加入 rejectedKeys，把非终态 defer 错当成 reject。

## 变更

- 最新别名事件只有 reject/mute 才将旧键加入 rejectedKeys。
- defer 仍保留原别名事件的终态，后续独立 accept 不受影响。
- 回归覆盖旧 accept → defer → 新 accept。

## 验证

- 修复前回归失败；修复后定向测试通过。
- 151 个测试文件、701 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
