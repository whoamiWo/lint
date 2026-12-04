# S7.115：拒绝空白裁决键

## 背景

claimKey 等裁决键只检查 length，纯空格输入被当成有效键查询并返回 404，而不是明确参数错误。

## 变更

- claimKey/conflictKey/winnerClaimKey 使用 trim().length 判断非空。
- 不修改键本身，合法含空格内容仍按原值精确匹配。
- 回归覆盖纯空格 claimKey 在查询前返回 CONFIG_INVALID/400。

## 验证

- 修复前纯空格键返回 404；修复后 API 7 测试通过。
- 152 个测试文件、710 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
