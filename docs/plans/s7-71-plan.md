# S7.71：代码块后的缩进标记边界

## 背景

`parseBlocks` 在 fenced code block 内不更新 `previousBlank`，继承围栏前的空行状态；fence 后接缩进伪标记时，可能误识别为真实自动区块并覆写代码示例。

## 变更

- `packages/core/src/markdown/block.ts`：消费 fenced 行时将 `previousBlank` 置为 `false`。
- `packages/core/tests/block.test.ts`：覆盖「空行 → fence → 四空格缩进伪标记」场景，确保仅解析真实区块。

## 验证

- 移除修复、保留测试时失败：错误解析出 `['fake', 'real']`；恢复后只解析 `['real']`。
- 区块测试 15/15 通过；typecheck、依赖边界、测试可达性、145 文件/653 测试、Web build、build-portable、verify-portable 全绿。
