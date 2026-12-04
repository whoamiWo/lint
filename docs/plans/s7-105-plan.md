# S7.105：preview 使用单一裁决快照

## 背景

buildPlan 开头读取裁决生成计划，结束前再次读取裁决计算 inputsHash。中途新增裁决会得到旧内容 + 新哈希，apply 无法识别这个不一致。

## 变更

- `readClaimDecisionsSafe` 同次读取同时返回 decisions 与有效事件 JSON 哈希。
- buildPlan 直接复用该哈希，不再二次读取。
- 回归在首次 listSources 后改写裁决文件，断言 plan.inputsHash 仍对应首次空快照。

## 验证

- 修复前哈希混入后写入的裁决而失败；修复后通过。
- 151 个测试文件、700 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
