# S7.177：用 SSR 输出测组件，不装 jsdom

## 背景

`apps/web/tests/` 有 10 个测试文件，覆盖的全是**逻辑模块**：`api.ts`、`overview.ts`、
`plan-view.ts`、`run-history.ts`、`search-tokenize.ts`、`highlight.ts` 里的 `splitHighlight`……
11 个 `.tsx` 组件一个都没有渲染测试。

`tools/release/check-coverage-map.mjs` 却报「每个源文件都至少被一个测试可达」。它做的是
import 传递闭包：`main.tsx` 引用 `App.tsx`，`App.tsx` 引用 `ClaimPanel`，于是 `ClaimPanel`
算「可达」。但可达不等于被执行 —— 今天的 `check` 全绿，`ClaimPanel` 里把来源行号打错、
把「待裁决」数成全部 claim，都不会有任何测试变红。

具体风险很实：来源追溯（`sourcePath:startLine`）是 S7.9 的核心交付物，用户看它来决定
「这条结论出自哪个文件的第几行」。它只有一行 JSX，没有逻辑函数可测，正落在测试盲区正中。

## 方案：不引入新依赖

装 `jsdom` + `@testing-library/react` 能让测试更"正规"，但要新增 2 个 devDependency、
一个 `environment: 'jsdom'` 切换，且项目至今没有浏览器环境测试基建。

用 `react-dom/server` 的 `renderToStaticMarkup` 就能覆盖这里真正要断言的东西：

- 给定 props 渲染出的 HTML 字符串是对的（分隔符、行号、条件分支）
- React 的转义真的生效（`<img onerror>` 进、`&lt;img` 出）
- 空状态与「只有某状态才有的按钮」确实只在那个状态下出现

SSR 与浏览器走同一套 render 路径（同一批组件函数、同一套元素构造），差别只在提交阶段。
放弃的是交互（`onClick` 不触发）与 effect —— 这些本来就没测过，也不是本轮目标。

## 变更

1. `vitest.config.ts`：`include` 增加 `apps/*/tests/**/*.test.tsx`。
2. `tsconfig.typecheck.json`：`include` 增加 `apps/*/tests/**/*.tsx`。
3. 新增 `apps/web/tests/components-render.test.tsx`，覆盖 3 个纯展示组件：

   **ClaimPanel**（S7.9–S7.11 的可见面）
   - 空 claims → 「还没有候选结论」
   - 每条显示 `pageKey · 来源 sourcePath:startLine · provider`
   - 只有 `candidate` 有接受/驳回按钮；`accepted`/`rejected` 没有
   - 「待裁决 N 条」只数 candidate，不数全部
   - `busy=true` 时两个按钮 disabled
   - claim 文本里的 `<img src=x onerror=alert(1)>` 必须被转义

   **RecoveryPanel**（S7.8 遗留的可见面）
   - 空 reports → 「没有待恢复记录。」
   - `recoverable` 显示「重建索引并重跑检查」按钮；`failed_unsafe` 不显示
   - `blockers` 逐条显示为「阻塞：…」

   **IssueList**
   - 空数组 → 「没有待处理问题。」
   - severity 映射到「需处理 / 建议处理 / 提示」，并带 ruleId
   - `blockKey` 为 null 时不出现多余的 ` · `

## 验证

- `corepack pnpm check` 全绿，测试数与文件数增加。
- 反向验证：临时把 `ClaimPanel` 的 `:{claim.startLine}` 改成 `:{claim.endLine}`，
  新测试必须变红；改回后全绿。不做这步就不知道这组测试是不是又一批摆设。

## 不做项

- 不装 jsdom / @testing-library。一旦装了，下一个组件就会只测交互、忘了断言文案，
  而文案才是用户真正看到的东西。
- 不测 `SetupWizard` / `SearchPanel` / `AdjudicationPanel`：它们用 `useState`，
  首屏虽可 SSR，但价值最高的部分（输入 → 提交 → 结果）需要交互，本轮够不着。
- 不做快照测试。整段 HTML 快照会因为加一个 className 就整片变红，逼人去 `-u` 更新，
  更新到后来没人再看 diff。
- 不改 `check-coverage-map.mjs` 来承认这个盲区。它检查的是「新模块有没有测试入口」，
  这个职责它做得对；「入口里有断言」不是 import 图能判断的。
