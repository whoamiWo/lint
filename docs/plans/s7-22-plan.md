# S7.22 计划：多来源合并与 CRLF 正确性

状态：已完成

## 背景：两个真实缺陷

### 1. 多来源映射同一页面时静默丢内容（内容丢失）

`build-plan` 逐个「有变化的来源」生成页面。当两个来源映射到同一个 `wiki_page`（frontmatter 或 explicit）时，
后处理的来源会整页覆盖先处理的，且没有任何警告。

实测（a.md、b.md 都映射 `topics/cache`）：

```text
防护前：
  plan.pages = [{ pageKey: 'topics/cache', action: 'create', sources: ['a.md'] },
                { pageKey: 'topics/cache', action: 'create', sources: ['b.md'] }]
  warnings   = []
  apply 后页面只剩 B 的条目
  二次 preview: changedSources = []       ← 丢失永久不可见

防护后：
  plan.pages = [{ pageKey: 'topics/cache', sources: ['a.md','b.md'] }]
  warnings   = ['topics/cache 由 2 个来源合并生成：a.md、b.md。']
  apply 后页面同时包含 A、B 条目与各自来源标注
  二次 preview: noop
```

### 2. CRLF 页面的行偏移假设错误

`lint/engine.ts` 的 `isEmptyOutsideGeneratedBlocks` 用「每行长度 + 1」手工累加字符偏移，
隐含假设行尾是 LF。CRLF 页面里偏移会少算，导致自动区块的标记行没有被正确剔除，
`EMPTY_PAGE` 漏报。`SOURCE_MISSING` 的行号推进也有同类问题（用整页是否含 CRLF 决定 +2）。

实测：CRLF 的空页面（仅标题 + 空自动区块）不产生 `EMPTY_PAGE`，LF 版本则正常产生。

这两条都属于「看起来没问题、但对用户表现为无提示的行为」：前者丢内容，后者少报问题。

## 变更

| 文件 | 内容 |
|---|---|
| `packages/core/src/plan/build-plan.ts` | 先为全部来源解析映射并按 `pageKey` 分组；组内任一来源有变化时，用**全组**来源合并生成 summary/entries/claims/sourcePaths，并给出合并警告 |
| `packages/core/src/lint/engine.ts` | 空页判定改为按行号剔除自动区块（不再手工累加偏移）；`SOURCE_MISSING` 行偏移逐行推进 `\r\n` / `\n` / `\r` |
| `packages/core/tests/multi-source-plan.test.ts` | 4 条：合并、只改一个来源、claims 归属、删除一个来源 |
| `packages/core/tests/lint-engine.test.ts` | 3 条 CRLF 用例：空页报 EMPTY_PAGE、人工内容不误报、行号与 LF 一致 |
| `docs/release/windows.md` | 说明多来源会合并并逐条标注出处 |

## 关键决策

- 选择「合并」而不是「检测到重复就拒绝」：来源文件里同一 `wiki_page` 的表达本身就是「这些资料属于同一主题」，
  页面条目本就带来源标注，合并不引入歧义；拒绝会让用户面对无法前进的状态。
- 合并顺序按来源路径字典序，保证同样的输入产出同样字节（幂等）。
- 合并时若只有部分来源变化，仍用**全组**来源重新渲染，避免未变化来源的条目被「顺手删掉」。

## 验收

1. 两个来源映射同一页面 → 单页、双来源条目、有合并警告、二次预览 noop ✅
2. 只改其中一个来源 → 另一来源的条目仍在 ✅
3. claims 的 `sourcePath` 与实际来源一致 ✅
4. 删除一个来源 → 页面保留、另一来源内容不丢 ✅
5. CRLF 空页产生 `EMPTY_PAGE`，CRLF 人工内容不误报 ✅
6. CRLF 与 LF 的 `SOURCE_MISSING` 行号一致 ✅
7. `pnpm check`：163 模块 / 613 依赖 0 违规；62 文件 / 366 测试全绿 ✅
8. 绿色包打包与 `verify:portable`（含穿越、鉴权、幂等、重建）全通过 ✅

## 本阶段不做

- 不做跨来源的去重合并（相同文本仍各出现一次，保留出处）；
- 不改 Web 展示层合并逻辑（plan 层已合并，界面无需改动）。
