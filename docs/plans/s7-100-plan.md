# S7.100：重建索引拒绝站外符号链接

## 背景

repairIndex 直接读取扫描得到的 sources/wiki 文件路径；目录或文件链接可把读取引向站外。已有工作区边界校验但重建流程未使用。

## 变更

- 每个来源与页面在 readFile 前执行 `isRealPathWithin`；越界抛 PATH_ESCAPE。
- 测试用 Windows 支持的真实文件 symlink 和扫描注入复现，防止依赖目录枚举实现。

## 验证

- 修复前 secret.md 被索引；修复后 PATH_ESCAPE。
- 151 个测试文件、695 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
