# S7.62：损坏运行枚举拒绝伪装

## 修复

`SqliteStore` 的 `asRun` 严格检查 mode（scan/plan/apply）与 status（running/success/failed）。非法值不再被转换为 apply/running，统一返回 DB_ERROR。

## 验证

- 新测试把已有运行记录改为 unknown：修复前正常返回 apply/running，修复后 DB_ERROR。
- 临时还原实现、保留测试，确认复红；恢复后通过。
- typecheck、140 文件/647 测试、Web build、build-portable、verify-portable 全部通过。

## 审查范围

运行历史与恢复 reviewer 均在 8 分钟超时，没有可用完整报告；主上下文已实际复现并修复本项。没有修改 apply 的成功/部分失败语义或恢复文件内容。
