# S7.107：跨行已接受结论可重建

## 背景

裁决 payload 的 text 可含换行，renderAcceptedClaim 原样输出多行，而 repairIndex 按行解析来源标注，导致已接受结论丢失。

## 变更

- renderAcceptedClaim 将换行及两侧空白折叠为空格，生成单个 Markdown 条目。
- 回归断言输出单行且 parseSourceAnnotation 可还原文本。

## 验证

- 修复前回归失败；修复后定向测试通过。
- 151 个测试文件、702 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。首次全量出现临时目录 afterEach 10 秒超时，单测及完整复跑通过。
