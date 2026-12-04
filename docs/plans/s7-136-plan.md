# S7.136：主 apply 写入目录真实路径校验

## 背景

safePagePath 只检查词法路径。Wiki 子目录为 junction 时，主 apply 的原子临时文件和 rename 可落到工作区外。

## 变更

- writeFileAtomic 接收 wikiDir，在父目录创建后验证真实路径仍在 Wiki 内。
- 越界返回 CONFIG_INVALID，阶段 A 按现有失败恢复流程记录。
- 正常写入路径保持相同原子 rename。

## 验证

- apply 相关 12 测试和类型检查通过。
- 154 个测试文件、723 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
