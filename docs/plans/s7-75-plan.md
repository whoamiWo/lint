# S7.75：ATX 标题缩进边界

## 背景

Markdown 允许 ATX 标题前置 0–3 个空格，抽取器却只识别列 0 的一级、二级标题，导致合法来源标题退回文件名且要点静默丢失。

## 变更

- `packages/core/src/synth/local-deterministic.ts`：一级、二级标题统一允许 0–3 个空格；标题提取复用同一正则。
- `packages/core/tests/synthesis-h1.test.ts`：覆盖缩进 H1/H2、原始条目行号，以及四空格代码不被识别为标题。

## 验证

- 修复前标题为 `a`、条目缺失；修复后标题为 `标题`，条目行号为 2，H2 同样通过。
- synthesis 相关测试 14/14 通过；typecheck、依赖边界、测试可达性、145 文件/658 测试、Web build、build-portable、verify-portable 全绿。
