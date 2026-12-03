# S7.54：冲突对象去重

## 修复

`computeStoredConflicts` 先按对象值的 trim + 小写形式去重，再生成冲突参与方。每个对象保留行号最早、再按 claimKey 稳定的代表记录。

此前 A/B 冲突中若存在 A、a 两条证据，会展示三个参与方；resolve 时同一对象的另一条记录会被当成负方驳回。去重后冲突是“不同对象”的裁决，而不是“不同证据行”的裁决。

## 验证

- 新测试 A/a/B 只返回 A、B 两个对象；移除修复复红。
- typecheck、135 文件/642 测试、Web build、build-portable、verify-portable 全绿。

## 边界

跨页冲突聚合、裁决 evidence snapshot 的完整迁移仍需要跨模块设计。本轮 reviewer 超时无完整结果，未采纳未复现的推测。
