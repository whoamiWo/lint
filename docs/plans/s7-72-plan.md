# S7.72：缩进代码中的伪围栏

## 背景

`parseBlocks` 的围栏起始正则允许任意空白缩进，导致四空格或 tab 缩进代码中的 ``` 被当成真实 fence，后续合法自动区块全部不可见。页面会被跳过，索引恢复也可能漏建区块和结论。

## 变更

- `packages/core/src/markdown/block.ts`：fence 起始仅允许 0–3 个空格，符合 Markdown 围栏边界。
- `packages/core/tests/block.test.ts`：四空格及 tab 两种缩进代码均包含伪 fence 与伪标记，验证后续真实区块及行号正常解析。

## 验证

- 移除修复、保留测试时失败：真实区块结果为 `[]`；恢复后仅解析 `real`，开始行号为 7。
- 区块测试 16/16 通过；typecheck、依赖边界、测试可达性、145 文件/654 测试、Web build、build-portable、verify-portable 全绿。
