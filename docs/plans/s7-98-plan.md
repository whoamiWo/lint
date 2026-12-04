# S7.98：裁决目标键严格字符串校验

## 背景

claim/conflict 裁决只以 truthy 判断 claimKey、conflictKey 和 winnerClaimKey。对象或数组随后与 SQLite 字符串键比较，会产生误导性 404 而非输入错误，与 note/actor 已有边界不一致。

## 变更

- 三类目标键必须为非空字符串；逐字段返回 CONFIG_INVALID / 400。
- claims API 新增对象 claimKey 回归。

## 验证

- 151 个测试文件、693 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
