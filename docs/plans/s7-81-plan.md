# S7.81：恢复临时文件清理边界

## 背景

`findTempFiles` 只检查文件名是否包含 `.lintwiki-tmp-`，`cleanupTempFiles` 随后直接删除。因此 `notes.lintwiki-tmp-backup.txt` 这类用户备份会被 doctor 恢复永久删除。

## 变更

- `packages/core/src/recovery/temp-files.ts`：只识别 `writeFileAtomic` 实际生成的 `<目标>.lintwiki-tmp-<UUID>` 完整后缀，不再按任意子串匹配。
- `packages/core/tests/recovery-tempfiles.test.ts`：验证用户备份和非 UUID 旧命名不会被清理。
- 恢复测试中的临时文件样本改为真实 UUID 命名，继续覆盖查找、清理、默认/自定义 Wiki 目录和恢复检查。

## 验证

- 修复前用户备份与相似名称文件均被删除，返回 removed=2；修复后均保留。
- 恢复相关 4 文件 16 测试通过；typecheck、依赖边界、测试可达性、149 文件/670 测试、Web build、build-portable、verify-portable 全绿。
