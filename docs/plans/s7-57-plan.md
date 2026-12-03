# S7.57：迁移后裁决保持驳回

## 修复

稳定键 reject 通过 legacyTargetKeys 取代旧 accept 时，折叠器此前跳过旧键但没有将它加入 rejectedKeys。下一次 claim 持久化只查旧键，可能重新导入已驳回结论。现在跳过被替代事件时保留旧键驳回。

修正 S7.51 测试：真实 reject 不需要 payload，移除多余 payload 使分支符合 CLI/server 实际写入。

## 验证

- 新断言：稳定键和旧键都在 rejectedKeys 中，accepted 为空；移除修复复红。
- typecheck、137 文件/646 测试、Web build、build-portable、verify-portable 全绿。
- 两个 CLI/server 只读 reviewer 超时，无额外采纳项。
