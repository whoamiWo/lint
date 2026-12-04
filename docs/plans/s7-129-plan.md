# S7.129：裁决损坏行显式诊断

## 背景

API 读取裁决日志使用宽松 parse，损坏行被静默忽略。用户可能以为 accept/mute 仍生效，但实际裁决已从界面消失。

## 变更

- parseAdjudicationsDetailed 返回有效事件与损坏行号；原 parseAdjudications 行为保持兼容。
- Web API 读取遇损坏行返回 DB_ERROR，附 lines，不将错误再次包装丢失 details。
- 回归验证 {broken 第一行使 GET /api/claims 拒绝继续。

## 验证

- 修复前损坏日志返回 200 空列表；修复后相关 2 文件 17 测试和类型检查通过。
- 154 个测试文件、719 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
