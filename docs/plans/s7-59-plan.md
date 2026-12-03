# S7.59：已接受结论不再提示低证据

## 修复

`CLAIM_LOW_EVIDENCE` 只针对待裁决候选。此前接受事件仍让该规则报警，与人工确认语义矛盾。裁决折叠器现在返回 acceptedKeys，Lint 排除已接受结论；驳回结论仍提示。

## 验证

- `claims-provenance.test.ts`：候选低置信度时有 CLAIM_LOW_EVIDENCE；接受后为零。
- 移除修复复红；恢复后通过。
- typecheck、137 文件/647 测试、Web build、build-portable、verify-portable 全绿。
- 两个只读 reviewer 超时，无额外采纳项。
