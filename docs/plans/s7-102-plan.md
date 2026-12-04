# S7.102：lint 拒绝 Wiki 越界链接

## 背景

runLintSuite 直接 join Wiki 路径并读取，绕过 buildPlan 与 repairIndex 的 realpath 防护，恢复流程仍会读站外链接。

## 变更

- 每页读取前检查 `isRealPathWithin(wikiDir, targetPath)`，越界 CONFIG_INVALID。
- 真实 symlink + 扫描注入回归覆盖 lint 独立入口。

## 验证

- 151 个测试文件、697 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
