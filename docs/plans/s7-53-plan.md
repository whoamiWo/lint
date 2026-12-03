# S7.53：恢复 journal 结构校验

## 修复

`readJournal` 不再把任意合法 JSON 当作恢复记录。现在检查 runId、planId、状态枚举、files 数组，以及每项 path、afterHash、writeStatus；结构错误返回 corrupt，不能进入自动恢复。

## 验证

- 新测试：缺 planId 的 `{"runId":"r","status":"writing","files":[]}` 从 ok 变为 corrupt；移除修复复红。
- typecheck、135 文件/641 测试、Web build、build-portable、verify-portable 全绿。

## 审查未采纳项

- 重建 claimKey 暂时不能改为空三元组 legacyEvidenceKey：全量测试证实会丢失已有 provider/confidence。恢复身份迁移需要同时保留旧键查找与结构化三元组，另行设计，不能用“统一公式”破坏可信度。
- 全恢复跨页事务涉及 StorePort 事务边界，不在本轮局部修改。
- 发布工具只读 reviewer 超时且无结果；便携构建与真实入口验证仍由主上下文完整执行并通过。
