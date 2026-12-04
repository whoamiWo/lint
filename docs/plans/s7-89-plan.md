# S7.89：Wiki pageKey 碰撞检测

## 背景

`a.md` 与 `a.MD` 在大小写敏感文件系统中可并存，却归一为同一 pageKey。repairIndex 覆盖页面元数据与搜索内容，runLintSuite 仅检查其中一页并收敛问题状态，造成静默漏检和错误关闭。

## 变更

- 新增 `packages/core/src/mapping/wiki-files.ts`，统一 Markdown 路径到 pageKey 的转换及重复检测。
- repairIndex 和 runLintSuite 在页面索引/问题状态写入前拒绝重复 pageKey，返回 `CONFIG_INVALID` 和冲突文件列表。
- 新增 `packages/core/tests/page-key-collision-s789.test.ts`，覆盖两条入口及重复检测辅助函数。

## 验证

- 修复前 repairIndex 返回成功且 lint 只检查一页；修复后两者均明确拒绝且 issues 保持空。
- Windows 大小写不敏感文件系统无法实际并存 a.md/a.MD，故两条端到端用例通过注入扫描结果模拟 Linux 情况，不能依赖本机磁盘测试确认该分支。
- 150 个测试文件、682 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
