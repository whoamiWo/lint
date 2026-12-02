# S7.42 计划：三方并行审计（17 个缺陷，含 4 个高严重度）

状态：已完成

## 背景

S7.41 之后测试全绿，但「绿」只说明现有断言覆盖的路径没坏。这一轮换做法：
派出 3 个并行只读 reviewer，分别盯 core 计划/应用/渲染链路、server/cli/web、以及
claims/search/lint/recovery/storage/llm。要求每条缺陷都用临时脚本实测复现，不接受
「看起来可疑」。

结果共 17 条真实缺陷，其中 4 条会造成数据损坏或安全边界突破。全部先写失败测试
（17 个新测试确认全红），再修复，最后跑完整验证链。

## 高严重度（数据损坏 / 安全边界）

### 1. journal runId 路径穿越（安全）

`journalPath = join(recoveryDir(root), `run-${runId}.json`)` 不校验 runId；
`/api/recovery/<runId>/recover` 把 URL 段 `decodeURIComponent` 后直接传进来，
`x/../../victim` 可读写 `.lintwiki/recovery` 之外的任意 `*.json`，
配合 `markRecovered` 能就地改写目标文件。

修复：`journalPath` 校验 `/^[A-Za-z0-9][A-Za-z0-9._-]*$/` 且不含 `..`，违规抛
`CONFIG_INVALID`；`readJournal`/`loadJournal` 把路径校验放在 try 之外，避免被
「记录不存在/损坏」的兜底吞掉；路由层 `safeDecode` 包住畸形百分号编码。

### 2. 已接受 claim 被 apply 从索引删掉

build-plan 会把「已接受但抽取不到」的 claim 渲染进页面（`appended`），但
`plan.claims` 只来自抽取结果。apply 阶段 B 用 `upsertClaims(..., {replace:true})`
写索引，于是 repairIndex 刚从页面恢复的 accepted claim 立刻被删，
`/api/claims` 看不到、下一次被 reject 的条目会以候选身份重新出现。

修复：`appended` 循环同时生成 `appendedClaims` 并入 `claims`。

### 3. stripInlineMarkdown 逐字符删 `* _ \``，破坏链接

`text.replace(/[*_`]/g, '')` 把 `[[a_page]]` 变成 `[[apage]]`、URL `x_y` 变成 `xy`，
写进页面即死链。

修复：先用占位符保护 `[[...]]`、`[x](url)`、行内代码，再剥强调标记，最后还原。

### 4. create 落盘区块 hash 与计划 nextHash 不等

`renderPageSkeleton` 用 `join('\n')` 在区块内容后多嵌一个换行，而
`replaceBlockContent` 是 `start 行 + 内容原样 + end 行`。create 之后磁盘区块内容
≠ 计划里的 nextHash；repairIndex 以磁盘为准写基线，下一次预览把从未改动的区块
判成 `write`（幽灵重写）。

修复：skeleton 改为字符串拼接，两种路径逐字节一致。

## 中严重度

5. `applySlice` 多来源同页整页互覆盖，且二次运行显示「无变更」。修复：按 pageKey
   分组、一次性合并渲染（与 build-plan 同策略）。
6. `parseBlocks` 只跳过 fenced code，不识别 4 空格/tab 缩进代码块，示例标记被当
   真实区块（页面被覆写或整页 UNCLOSED）。修复：增加缩进代码块状态机。
7. doctor 不带 `--run` 时无条件输出「没有发现待恢复记录」；`--mark-completed` 被
   放在「可自动恢复」门禁之后（not_applied/corrupt 恰恰最需要它），且实际写的是
   `recovered`。修复：列举 `listJournalFiles` 的未收口记录；mark-completed 走
   `markCompleted` 且不再被门禁挡住。
8. 恢复链路硬编码 `wiki` 目录：`config.wiki` 改名后 hash 永远对不上，任何恢复都判
   `failed_unsafe`，临时文件永远清不掉。修复：`inspectRecovery`/`findTempFiles`/
   `cleanupTempFiles` 增加 `wikiDir` 参数，调用方传 `resolve(root, config.wiki)`。
9. `persistNormalizedClaims` 落 `evidence[0]`，而 claimKey 绑定的是
   `evidence.find(sourcePath === input.sourcePath)` 的那条 → 落库行号/路径与 key
   对不上。修复：抽出 `primaryEvidence`（按 claimKey 反查证据），normalize/persist
   共用。
10. `renderEntries` 把路径里的 `]` 转义成 `\]`，repairIndex 正则捕获转义文本 →
    claimKey 漂移，重建索引后「已接受」翻回「待裁决」。修复：repairIndex 反转义。
11. `GET /api/plans/<id>` 对损坏 `plan_json` 裸 `JSON.parse` → 500。修复：捕获后
    返回 `DB_ERROR`。

## 低严重度

12. `GET /api/pages/%E0` 等畸形编码抛 `URIError` → 500。修复：`safeDecode` → 400。
13. recover 先 `cleanupTempFiles` 再判可恢复，会误删另一实例进行中的原子写临时文件。
    修复：先判定，再清理。
14. recovery 路由原本在 `needsInit` 门禁之前。修复：移到门禁之后。
15. `initializeWorkspace` 的 mkdir/writeFile fs 错误逃逸成 500。修复：捕获后返回
    `{ok:false, reason}`（EEXIST/ENOTDIR 给专门文案）。
16. BLOCK_BASELINE_MISSING 的 evidence 可能是内部指纹（`unknown_baseline:entries:none`），
    白名单直接展示。修复：展示层按形态兜底隐藏（不动 evidence 文本，避免破坏
    issue 指纹稳定性）。
17. `links.ts` wiki 分支归一化为空串仍 push → 引擎误报 `LINK_BROKEN`。修复：跳过。

## 明确不改

- `computeInputsHash` 不含 adjudications：preview/apply 之间修改裁决不触发 stale，
  是设计取舍，写入的是同一份来源，不构成数据损坏。
- `applySlice` 的 `mode:'apply'` 在产品内无调用方：仍按缺陷 5 修复，避免导出 API
  留坑。
- 低置信备注（config 相对路径 `../outside`、`llm/http.ts` 先读全量再判大小）：
  前者是本地可信输入且绝对路径属于设计支持，后者有 timeout 兜底，不在本轮处理。

## 验证

- 红测：17 个新测试（core 9、apps 8）确认全红，失败原因与报告机制一致。
- 修复后：`pnpm typecheck`、`pnpm check`（93 文件 / 509 测试）、web build、
  `build-portable` + `verify-portable`（二次 preview 幂等 / 删索引重建 / 穿越被拒）
  全部通过。
- 补充回归测试：`recovery-wikidir.test.ts`（2 条）、`claims-primary-evidence.test.ts`
  （1 条），对应缺陷 8、9。
