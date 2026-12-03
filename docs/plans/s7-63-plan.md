# S7.63：结论来源行号完整性

## 修复

- 新增 `asClaim` 统一转换 `listClaims` 和 `listAllClaims`，避免两条路径校验不一致。
- startLine/endLine 必须是安全整数、至少为 1，且 endLine 不早于 startLine。
- 非法来源位置统一返回 DB_ERROR，不再向用户显示第 0 行或反向范围。

## 验证

- 新测试直接篡改 SQLite 为 0/-2：修复前正常返回，修复后 DB_ERROR。
- 临时还原实现、保留测试，复现 `Received: 0`；恢复后通过。
- typecheck、141 文件/648 测试、Web build、build-portable、verify-portable 全部通过。

## 审查说明

两个存储 reviewer 均超时，没有可用报告；本项由主上下文实际读取代码和复现。
