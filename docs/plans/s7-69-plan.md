# S7.69：裁决 JSONL 事件结构校验

## 背景

裁决日志此前只检查 targetKey 和 decision 是否为字符串。未知决定或不完整事件进入折叠后，会覆盖同一目标的有效裁决，产生未定义行为。

## 变更

- `packages/core/src/adjudication/jsonl.ts` 校验 issue/claim/conflict 目标类型。
- 决定限定为 accept/reject/merge/defer/mute/resolve。
- 校验 id、actor、note、evidenceSnapshotHash、createdAt 及非空 targetKey。
- 非法行继续沿用单行容错：跳过，不让整份历史失效。
- `packages/core/tests/adjudication-schema-s769.test.ts` 覆盖未知 `accepted`。

## 验证

- 修复前未知事件被返回；修复后跳过。
- 移除修复、保留测试再次失败，恢复后通过。
- 14 个相关裁决/claim 测试文件、63 个测试通过。
- typecheck、144 文件/651 测试、Web build、build-portable、verify-portable 全绿。
