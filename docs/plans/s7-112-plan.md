# S7.112：严格校验裁决 payload

## 背景

parseAdjudications 只验证事件外层，非法 payload 会进入 accepted claims 和页面重建，破坏来源行号与类型不变量。

## 变更

- 新增 validClaimPayload，校验非空 text/sourcePath、正整数行号与 endLine >= startLine。
- provider/model 若存在必须为字符串（model 可 null）。
- 回归覆盖 startLine=0、endLine<startLine 和有效载荷。

## 验证

- 修复前非法 payload 被接受；修复后相关 2 文件 17 测试通过。
- 152 个测试文件、707 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
