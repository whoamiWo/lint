# S7.91：零写入计划收敛来源索引

## 背景

apply 阶段 B 只遍历 writablePages。计划因人工页面/未托管页面等原因不写入任何文件时，即使 apply 成功，来源表仍保留旧哈希或 pageKey=null，下一次 preview 重复报告相同变更，计划永远不收敛。

## 变更

- `packages/core/src/apply/apply-plan.ts`：先为计划全部页面的 sourcePaths 写入当前扫描快照，再对 writablePages 更新页面、区块和结论索引。
- `packages/core/tests/apply-empty-s745.test.ts`：未托管已有页面导致零写入，断言 apply 后来源已映射且下一次计划 changedSources 为空。

## 验证

- 新回归测试通过，零写入计划仍可成功完成。
- 150 个测试文件、684 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
