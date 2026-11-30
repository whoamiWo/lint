# ADR-001：Markdown 写回采用原文区间替换，禁止序列化落盘

- 状态：已接受
- 日期：计划阶段冻结

## 决策

`remark` / `unified` 只用于**读取**：解析 AST 与 `position`（行、列、offset）。任何写回磁盘的行为一律采用「原始文本 + 区间替换」：

```
out = raw.slice(0, startOffset) + injected + raw.slice(endOffset)
```

禁止将 `remark-stringify` 或任何 Markdown 序列化器的输出写入用户文件。

## 理由

1. 本产品以 Markdown 为唯一真源，且要求自动区块外内容**字节级不变**。
2. remark 的序列化不是 round-trip 无损的：列表标记会被统一（`*` → `-`）、强调符会被统一（`__x__` → `**x**`）、setext 标题会转 atx、表格会补空白、引用块空行会被改写、frame/MDX 语法可能被重新格式化。
3. 一旦序列化落盘，用户在自动区块外的任何风格选择都会在下次编译被静默改变，直接违反核心原则。

## 后果

- 需要自己维护「区块起止 offset → 替换」的最小拼接逻辑，代码量小但与区块解析强绑定。
- 区块内内容的注入也必须自行拼接，不得借助序列化器。
- 必须保留 BOM、CRLF、文件末尾换行等细节。
- 行号定位使用 AST 的 `position`；offset 直接来自 `position`，不做二次计算。

## 失效条件

若 S0 的 round-trip 契约测试表明「解析 → 不做任何修改 → 原文逐字节相同」无法保证，或 remark 无法稳定给出 offset，则降级为**自研行级扫描器**（以行首标记匹配区块边界）。该降级不改变本 ADR 的结论方向：仍不允许序列化落盘。

## 验证

`packages/core/src/markdown/__tests__` 中的保真测试：

- CRLF 文件、带 BOM 文件、中文全角标点、代码块内的伪标记、多个区块、标记错序。
- 空区间替换后输出必须与原文逐字节相同（`Buffer.compare === 0`）。
