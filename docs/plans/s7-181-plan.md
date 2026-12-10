# S7.181 计划：解释「未映射」，让放进 sources 的文件真的能变成页面

## 背景（走查取证）

用绿色包模拟普通用户：`.lintwiki/config.json` 只写 `{"sources":"sources","wiki":"wiki"}`，`sources/` 下放两个正常 Markdown（`cache.md`、`deploy.md`），跑 `preview`：

```
扫描 2 个来源，本次涉及 0 个页面。
新建 0 · 更新 0 · 冲突 0 · 跳过 0 · 未映射 2
```

**一个页面都不生成，且没有任何解释。** `preview --json` 里只有 `skipped: [{path:'cache.md', reason:'unmapped'}]`。

根因：`config.pageMapping.strategy` 默认是 `frontmatter`（`packages/core/src/config/schema.ts:39`），要求文件头有 `wiki_page` 字段；`page-key.ts:65` 在缺字段时返回 `MISSING_FRONTMATTER_KEY`，`build-plan.ts:230` 把它折成 `unmapped`，文案层只打印数量。

而 Web 的 `SetupWizard` 会让用户显式选择策略（用户级 init 走 `initializeWorkspace`，带 `pageMapping`）。于是同一个产品两条入口行为不一致：图形入口能出页面，手写最小配置的 CLI 用户则面对「什么都没发生」。

## 目标

1. `preview` 在存在 `skipped` 时，说明**每个路径为什么被跳过**，并给出**可直接执行的两条改法**。
2. 文案按 `strategy` 与 `reason` 分支，不打印与该配置无关的建议。
3. 关键词、字段名必须与实现一致：`frontmatterKey` 实际取值、`pageMapping.strategy` 的实际可选值。
4. 不改默认策略（见「取舍」），不改 plan 结构，不动写回路径。
5. 无人被跳过时（`skipped` 为空）输出与今天逐字节一致——避免无谓噪声与既有断言抖动。

## 取舍：为什么不直接把默认策略改成 `directory`

改成 `directory` 确实更符合「放进去就出页面」的直觉，但它是产品语义变更：pageKey 从「作者显式声明」变成「由文件路径推导」，已有工作区的页面 key 可能整体漂移（`a/b.md` → `a/b`，重命名文件即改名）。这需要 ADR 级决策与迁移方案，不该塞进一次提示改进里。

本轮只做提示层：把「静默无事发生」变成「明确告诉你两种改法」。默认策略是否调整，留作独立议题。

## 实现

`apps/cli/src/commands/preview.ts`：

- `formatPlanSummary(plan, hints?)` 增加可选第二参 `{ pageMapping?: { strategy: string; frontmatterKey: string } }`（保留单参调用兼容）。
- 新增 `describeSkipped(skipped, hints)`，按 `reason` 分组输出：
  - `unmapped` + `frontmatter`：列出路径；原因「当前按 frontmatter 取页面 key（字段 `wiki_page`），这些文件没有该字段」；改法 1 给可复制的 frontmatter 片段，改法 2 给 `config.json` 片段。
  - `unmapped` + `explicit`：目前 `pageMapping.explicit` 里没有登记这些路径；给出登记片段。
  - `unmapped` + `directory`：路径无法转成合法 key，提示检查文件名/目录名（`slugSegment` 会剥掉符号，但 `..`、盘符、反斜杠不会被接受）。
  - `invalid_page_key`：`wiki_page` 取值不合法——不能以 `/` 或 `\` 开头、不能含盘符、不能含 `..`、不能含反斜杠。
  - `read_error`：读取失败，检查权限或文件编码。
  - 每类最多列 5 条路径，其余折叠为「等 N 个」。
- `runPreviewCommand` 把 `config.pageMapping` 传进去。

## 测试

新增 `apps/cli/tests/preview-skip-hint.test.ts`：

1. 最小配置（默认 frontmatter）+ 无 frontmatter 的 `cache.md`：输出含 `未映射 1`、`wiki_page`、`cache.md`、两条改法关键词；且含 `strategy` 片段。
2. 同工作区加了 `wiki_page: cache` 后重跑：不再出现未映射说明（`skipped` 为空）。
3. `directory` 策略 + 正常文件：输出不含「未映射」说明，与旧输出一致。
4. `frontmatter` 策略 + 非法 `wiki_page: ../x`：输出含 `invalid_page_key` 的可读解释（不是裸枚举名）。
5. 路径超过 5 条时出现「等 N 个」。

## 验证

- `corepack pnpm exec vitest run apps/cli/tests/preview-skip-hint.test.ts`
- 反向验证：删掉 `describeSkipped` 调用 → 5 条测试中相关断言变红。
- 用绿色包重跑走查第 2 步，确认普通用户现在能看到可执行的两条改法。
- `corepack pnpm check` 全绿。
