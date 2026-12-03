# S7.60：来源重新映射立即生成目标页面

## 背景

来源磁盘内容不变、但 frontmatter 或 explicit 映射从页面 A 改为 B 时，原计划只比较来源 hash。已有关联 pageKey 的来源会被视为无变化，B 不进入本批页面，必须再预览一次才生成。

## 变更

| 文件 | 变更 |
| --- | --- |
| `packages/core/src/plan/build-plan.ts` | 变更检测同时解析当前映射；已关联来源的目标 pageKey 改变或变为未映射时标记 modified |
| `packages/core/tests/remap-source-s760.test.ts` | 已有页面 B、来源内容不变的 explicit 重映射集成回归测试 |

## 验证

- 修复前：`expected false to be true`，第二次计划不包含 B。
- 修复后：第二次计划立即包含 B。
- 临时还原 `build-plan.ts`、保留测试，重新出现同样失败；恢复修复后通过。
- `corepack pnpm typecheck`：通过。
- `corepack pnpm check`：138 文件、645 测试通过。
- Web build、build-portable、verify-portable：通过。

## 不做项

- 保留旧页面及其人工内容，不自动删除或搬移；仅确保新目标页面当轮生成。
- 已接受条目继续按“来源 + 文本”去重，避免不再可抽取的接受条目每轮重复追加。
