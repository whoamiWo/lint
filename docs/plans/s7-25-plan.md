# S7.25 计划：extract persist 页面归属 + 断链解析修复

状态：已完成

## 背景

两处把「来源路径/链接文本」直接当页面 key 用，产生用户可见的错位：

1. `extract --persist` 把候选 Claim 挂在 `options.source.replace('.md', '')` 上，
   而 `resolvePageKey` 的实际页面 key 可能来自 frontmatter `wiki_page` 或 explicit 映射。
   frontmatter 映射 `sources/note.md → topics/cache` 时，候选挂到不存在的 `note` 页面：
   页面详情看不到候选、冲突检测分不到组。
2. `LINK_BROKEN` 只按「wiki 根目录精确匹配」判定：
   - 相对链接 `[说明](sub/other.md)` 在 `topics/a.md` 里指向 `topics/sub/other`，却被报断链；
   - Obsidian 短链接 `[[cache]]` 匹配不到 `topics/cache`，所有短链接都误报。
   正常页面会被报出一堆假断链，真断链反而淹没在噪音里。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/cli/src/commands/extract.ts` | persist 前用 `resolvePageKey` 计算归属页面；unmapped 时回退到路径派生 key |
| `apps/cli/tests/extract-persist.test.ts` | 1 条回归测试：frontmatter 映射的页面 key 决定候选归属 |
| `packages/core/src/lint/engine.ts` | 新增 `linkResolves`/`joinPosix`：依次尝试根目录相对、所在目录相对、`/` 开头、无路径段短链接按页面名匹配 |
| `packages/core/tests/lint-engine.test.ts` | 4 条：相对链接、短链接不误报；真断链仍报；同名短链接匹配不掩盖带路径断链 |

## 验证

- 移除修复后 4 条测试全部失败（`topics/sub/other`、`[[cache]]` 被误报；候选挂在 `note` 而非 `topics/cache`），修复后全绿。
- `pnpm check`：164 模块 / 622 依赖 0 违规；63 文件 / 376 测试全绿。

## 本阶段不做

- 不为链接证据记录「实际解析到的页面」（证据保留原文本目标，便于定位原文）；
- 不校验外链可达性（本地优先，不发网络请求）。
