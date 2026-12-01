# S7.32 计划：证据行号校验形同虚设 + 强调标记条目被误丢

状态：已完成

## 背景

`normalizeClaims` 的 `quoteExists` 结尾带一个整文件兜底：

```ts
return lines.slice(startLine - 1, endLine).join('\n').includes(quote) || content.includes(quote);
```

导致两个方向的错位（均已实测复现）：

1. **行号校验形同虚设**（高）：模型把证据行号写错，只要这句话在文件**任意**位置出现，
   `content.includes(quote)` 就放行——引用行号与原文对不上照样入库，「证据可追溯」被破坏。
   实测：行号声明为 3、实际在 5 的引用，保留入库。
2. **强调标记条目被误丢**（高）：本地抽取会去掉 `**` 等标记，而核对却拿原文逐字比对，
   `- 使用 **Redis** 缓存。` 的真实引用被当成 `QUOTE_NOT_FOUND` 丢弃，
   `extract --persist` 后候选列表为空。实测同文件：kept 0，dropped `QUOTE_NOT_FOUND`。

## 变更

| 文件 | 内容 |
|---|---|
| `packages/core/src/markdown/inline.ts`（新增） | `stripInlineMarkdown`（去强调/行内代码/链接）与 `normalizeForComparison`（再加去行首结构符号、折叠空白），行内标记处理单一来源 |
| `packages/core/src/claims/normalize.ts` | `quoteExists` 改为：行区间内先逐字比对，再比对 `normalizeForComparison` 两侧；**删除整文件兜底** |
| `packages/core/src/synth/local-deterministic.ts` | 改用共享的 `stripInlineMarkdown`，删除私有 `stripMarkdown`（行为不变，防止两侧漂移） |
| `packages/core/tests/claims.test.ts` | 4 条：行号伪造被拒、强调标记被采信、跨行引用折叠核对、截断引用仍被拒 |
| `apps/cli/tests/extract-persist.test.ts` | 1 条端到端：含 `**` 的条目 persist 后出现在候选列表 |

## 验证

- 失败测试先行：3 条 claims 用例 + 1 条 CLI 端到端全部实测失败；
- 回滚验证：`git checkout` 分别回退 `normalize.ts`，对应测试重新失败；恢复后全绿；
- 验证链全过：typecheck → `pnpm check`（172 模块 / 646 依赖 0 违规；68 文件 / 407 测试全绿）→ web build → build-portable → verify:portable。

## 本阶段不做

- 不改 `claimKey` 计算（`subject+predicate+object+sourcePath:lines`），与历史一致；
- 不校验 `quote` 与行内容是否**逐字一致**（允许去标记、折叠空白后的等价，避免误杀真实引用）；
- 不处理块级代码围栏内的引用（`extractEntries` 已跳过围栏，引用天然不含围栏内容）。
