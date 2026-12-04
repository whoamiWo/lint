# S7.123：恢复记录 beforeHash 校验

## 背景

afterHash 已要求字符串，但 beforeHash 未校验。数字或对象会进入恢复前后哈希比较，造成错误恢复判断。

## 变更

- beforeHash 仅允许 undefined/null/字符串。
- 其他类型整条记录判为 corrupt，禁止恢复执行。
- 回归覆盖数字 beforeHash。

## 验证

- 修复前非法哈希返回 ok；修复后新增回归通过。
- 153 个测试文件、717 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
