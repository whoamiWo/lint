# S7.43 三方并行审计（Lint 引擎 / Web 状态机 / 发布工具链）

## 背景

S7.42 覆盖了 plan / apply / recovery / slice / claims / render 六个模块。按依赖图继续向外，
本轮审计三条尚未深挖的链路：

1. **Lint 引擎**（规则、指纹、套件收敛）——问题身份的稳定性直接决定用户裁决是否可信；
2. **Web 纯逻辑与状态机**（错误态、请求竞态、计划展示、apply 结果）——界面是用户唯一入口，
   静默失败最难排查；
3. **发布/构建工具链与 CLI 入口**——验证脚本假绿意味着「全部通过」不可信。

方法：三个只读 reviewer 并行实测（探针放 `/tmp`，不改仓库），主上下文负责核实、写红测、
修复与验证。三份报告共 20 条可复现缺陷，其中 8 条为高危。

## 高危

### H1 指纹含行号，muted/reject 裁决被行号漂移推翻

`packages/core/src/lint/fingerprint.ts` 把 `String(line)` 计入指纹；`isIssueSuppressed`
（`packages/core/src/adjudication/jsonl.ts`）的 `evidenceSnapshotHash` 同样含行号。
页面在问题上方插入一行，同一问题就换了身份：用户裁决失效、问题以 `open` 复活，
`store.ts` 的 `SET line=?` 成为死代码。

修复：指纹与快照都去掉行号；新增 `legacyFingerprintIssue` 保留旧公式，仅用于升级过渡：

- `makeIssue` 附带 `legacyFingerprint`；
- `syncIssues` 新指纹未命中时按旧指纹再查，命中则把该行的 `fingerprint` 原地迁移
  （`muted` / `resolved_at` 随行保留）；
- `isIssueSuppressed` 新快照未命中时回退旧事件（旧事件快照含行号，行号已漂移的救不回，
  已作为限制记录）。

代价：同页、同区块、同证据的两处问题合并为一条指纹——去重语义更好，可接受。

### H2 vite build 不扫 sources，H1 标题下的条目全部静默丢失

`packages/core/src/synth/local-deterministic.ts` 的 `extractEntries` 只在 `##` 二级标题下
抽条目；H1 分支把 `inSection` 置为 `false`。而「H1 + 列表」是最常见的笔记形态：

```
# 标题
- 配置要显式写。
- 变更要留来源。
```

preview 显示「新建 1 · +1/-0 行」，apply 后 entries 区块为空、summary 写「0 条要点」。
便携版端到端走一遍即可复现（S7.43 起步就是踩到这个）。

修复：H1 也开启要点区（文档标题同样是章节边界），标题前的前言区仍不抽取。

### H3 CLI 等号式参数被静默忽略

`apps/cli/src/index.ts` 用 `argv.indexOf(flag)` + 下一项取值，于是：

- `--plan=plan_abc` → 忽略，`apply` 用最新计划；
- `serve --port=7820` → 端口没生效；
- `preview --dry-run`（不存在的开关）→ 忽略后**真的写了 Wiki**；
- `--root=` 空值 → 回退 cwd 并写文件。

修复：新增 `apps/cli/src/args.ts`（`COMMAND_SPECS` 白名单 + `parseArgs`），支持
`--flag value` 与 `--flag=value`，未知标志、空值、布尔带值一律报错；`apps/cli/src/index.ts`
的 `runAsync` 全面改用解析结果，位置参数只允许 `claims` / `conflicts` / `search` 使用。

### H4 已接受的候选结论在 apply 阶段被删回索引

`build-plan` 会把「已接受但不在本次抽取结果里」的 claim 渲染进页面，但 `plan.claims`
只来自 `extractions.flatMap`。apply 阶段 `upsertClaims(..., { replace: true })`
随即把这些 claim 从索引删掉——页面里还写着，`/api/claims` 却查不到。

修复：`build-plan` 同时收集渲染进去的 accepted claims 并并入 `plan.claims`。
`claims-lifecycle.test.ts` 原本靠「再跑一次 repairIndex」掩盖了这个缺口。

### H5 行内 Markdown 剔除破坏链接与下划线

`packages/core/src/markdown/inline.ts` 用 `text.replace(/[*_`]/g, '')` 字符级剔除：
`[[a_page]]` → `[[apage]]`、`https://example.com/x_y` → `xy`，正文里出现的大批死链
（`[[a_page]]` 与页面 `a_page` 都对不上）。

修复：先用占位符保护 `[[...]]`、`[x](url)`、`` `code` ``（代码只去反引号保留内容），
剔除 `*`/`_`/`` ` `` 后再还原。

### H6 静态分支对 HEAD 回 401，缺失脚本回 200 HTML

`apps/server/src/app.ts` 只把 `GET` 放进免口令静态分支：HEAD 探活/缓存工具一律 401。
`serveStatic` 对任何未命中路径回退 `index.html`，于是 `/assets/missing.js` 返回
`200 text/html`——浏览器把 HTML 当 JS 解析，白屏且因 200 状态码极难排查。

修复：HEAD 与 GET 同走静态分支（HEAD 空正文）；只有「无扩展名」的路径才 SPA 回退，
带扩展名的缺失资源直接 404；静态响应补 `x-content-type-options: nosniff`。

### H7 Web：搜索结果打开页面被裁决面板挡住

`apps/web/src/App.tsx` 的 `selectedIssue` 与 `page` 互不清除，渲染时 `selectedIssue` 优先。
用户在搜索里点「打开页面」后看到的是旧问题详情，页面静默不显示。

修复：`openPage` 清 `selectedIssue`；问题列表回调改为 `setPage(null)` + 选中 issue
（裁决面板只需要 issue，不该顺手拉页面）。

### H8 Web：SearchPanel 竞态与异常未捕获

`apps/web/src/components/SearchPanel.tsx` 无请求序号、无 `try/catch`：慢的旧响应覆盖新结果，
网络异常直接变成未处理的 rejection；高亮 needles 用实时输入框内容，与产生 hits 的查询不一致。

修复：`requestId` 序号防覆盖；异常经 `describeFailure` 落到界面；`searchedQuery`
单独保存，高亮只按它计算。

## 中危

### M1 apply 阶段 B/C 失败时界面显示成功

`api.apply` 返回的 `partialFailure` / `requiresDoctor`（索引或 Lint 失败但页面已写入）
被 `App.tsx` 丢弃，用户以为全部成功。修复：新增 `apps/web/src/plan-view.ts` 的
`applyOutcomeNotice`，把部分失败翻译成横幅提示。

### M2 overview 全有或全无

`apps/web/src/overview.ts` 正常分支用 `Promise.all`，单个接口失败会抹掉整个概览。
修复：`Promise.allSettled` + `sectionErrors`，失败的区块单独提示，其它区块照常显示。

### M3 找不到的页面、损坏的计划直接 500

`GET /api/plans/<id>` 对损坏的 `plan_json` 裸 `JSON.parse` → 未捕获 → `500 INTERNAL`；
畸形百分号编码（`/api/pages/%E0`）`decodeURIComponent` 抛 `URIError` → 同样 500。

修复：`routes.ts` 统一 `safeDecode`（失败 → `400 CONFIG_INVALID`）；`getPlan`
解析失败 → `DB_ERROR`。

### M4 恢复接口可穿越读写任意 JSON

`POST /api/recovery/<runId>/recover` 的 `runId` 解码后直接拼进 journal 文件名，
`journalPath` 无任何校验：`../` 可读写工作区外的 `*.json`（含删临时文件）。

修复：`journalPath` 校验 `/^[A-Za-z0-9][A-Za-z0-9._-]*$/` 且不含 `..`，违规抛
`CONFIG_INVALID`；`loadJournal` / `inspectRecovery` 的校验错误不再被吞成 missing。

### M5 recover 先清理临时文件再判安全

`recoverRun` 先 `cleanupTempFiles` 再判 `recoverable`：运行标识不安全或状态不符时，
已经删掉了另一实例正在写的 `.lintwiki-tmp-*` 文件。

修复：先 inspect → 非 `recoverable` 立即 409 → 再清理 → 清理过则二次校验。

### M6 doctor 在恢复场景下给出错误结论

- 不带 `--run` 时无条件输出「没有发现待恢复记录」并返回 0（`listJournalFiles` 导出零调用）；
- `--mark-completed` 在 `status !== 'recoverable'` 拒绝之后才判断，而 `not_applied` /
  `corrupt_journal` 恰恰最需要它；且它调的是 `markRecovered`（写 `recovered`）。

修复：无 `--run` 时列举未收口 journal（`writing` / `indexed` / `failed_recoverable`）；
`--mark-completed` 提前到恢复门禁之前并真正调用 `markCompleted`（不碰任何文件）。

### M7 recovery 硬编码 `wiki/`

`temp-files.ts` / `inspect.ts` 用 `resolve(root, 'wiki')` 而不是 `config.wiki`：用户把
wiki 目录改名后所有文件哈希都是 missing，状态恒 `failed_unsafe`，临时文件恒为空。

修复：`findTempFiles` / `cleanupTempFiles` / `inspectRecovery` 接受 `wikiDir`，调用方
（server、CLI）传 `config.wiki` 解析后的路径；不传时回退 `<root>/wiki` 保持兼容。

### M8 已接受 claim 的证据与 claimKey 不一致

`persist.ts` 落 `claim.evidence[0]`，而 `claimKey` 绑定 `normalize.ts` 里
`evidence.find(item => item.sourcePath === input.sourcePath)`：多来源时落库行号/路径与
key 不一致，repair 后对不上。

修复：抽出 `evidenceKey` 与 `primaryEvidence` 共用，落库与 key 用同一份证据。

### M9 页面骨架多一个换行，导致幽灵重写

`renderPageSkeleton` 用 `join('\n')`，区块内容后多嵌一个换行：create 落盘后的区块内容
不等于计划里的 `nextHash`，repair 以磁盘为准写基线，下次 preview 把没变的区块判成 `write`。

修复：改为与 `updateAutoBlocks` 逐字节一致的字符串拼接。

### M10 缩进代码块里的标记被当成真实区块

`parseBlocks` 只跳过 fenced code；4 空格/tab 缩进的代码块里出现的
`<!-- wiki:auto:start -->` 示例会被当作真区块解析。

修复：增加缩进制代码块状态机（空行后以 4 空格/tab 开头的行进入代码块，非缩进行退出）。

### M11 发布验证脚本假绿

`tools/release/verify-portable.mjs`：

- 从不请求 `GET /`，`web/` 为空或损坏也能绿；
- 从不跑用户真正双击的 `LintWiki.cmd`；
- 幂等断言 `[].every()`，没有「第一次 preview 必须产出页面」的前置（实测二次 preview 就是空计划）。

修复：`checkServedBundle` 断言 `GET /` → 200 + `text/html` + `id="root"`；新增
`checkRealEntry` 用 `cmd /c LintWiki.cmd --no-open` 启动、等 URL、请求首页、确认
`LintWiki-Workspace` 自动创建；幂等检查保留「第一次 preview 产出 1 页」的前置。

### M12 `tar -a` 不保证产出 ZIP

`tools/release/make-zip.mjs` 在非 Windows 上用 `tar -a`：GNU tar 会把 tar 字节写进
`.zip` 文件，退出码 0，发布包直接损坏。修复：校验产物魔数（`PK`），否则报错说明需要 bsdtar。

### M13 覆盖检查靠文件名子串

`tools/release/check-coverage-map.mjs` 判断「测试全文里是否出现文件名子串」：注释提一句
就算覆盖，且 `app.ts` 这种短名结构性必过。修复：从测试文件的 import/require 说明符出发
解析真实路径（相对路径、`@lintwiki/*` 别名、`.js`→`.ts`、`index`），做传递闭包，
只有真实引用链算覆盖。

## 低危

- `normalizeLinkTarget` 空栈 `pop()` 吃掉领先的 `..`：深页 `../sibling/b.md` 误报
  `LINK_BROKEN`。修复：栈顶非 `..` 才 pop。
- 同一函数不做 `decodeURIComponent`：`[p](my%20page.md)` 对「my page」误报。修复：
  解码失败时退回原值。
- `planConflictDrafts` 与引擎 `BLOCK_BASELINE_MISSING` 对同一区块双报：套件侧按
  `planMissingBaseline` 集合过滤，避免重复。
- `run-suite` 用 `${pageKey}.md` 回拼扫描路径，大小写敏感文件系统上 `Foo.MD` 会 ENOENT：
  改回用扫描得到的真实路径映射。
- `fixture-gen` 的关联链接用当前文件的 topic 拼目标 pageKey，而目标文件的 topic 是另外
  随机抽的：生成的 fixture 自带断链。修复：topic 按 index 确定性轮转，链接指向目标
  index 的 topic。
- `bench-lint` 的 `Number(argv[2])` 对非法值给 `NaN`：一次不循环、打印 `null`、退出码 0。
  修复：显式拒绝非正整数。
- `apps/web/src/api.ts` 无条件 `response.json()`：非 JSON 响应统一变成「操作失败」。
  修复：先取文本再解析，失败抛 `BAD_RESPONSE`（保留原始状态码信息）。
- `PlanReview` 声明了 `skipped` 字段却零引用；来源级 `skipped`（未映射、路径非法、
  区块畸形、非托管）既不展示也不计数，未映射文件被静默排除还显示「没有需要变更的内容」。
  修复：`plan-view.ts` 提供中文标签，摘要计数并列出跳过原因。
- `issue-evidence.ts` 直接把 `unknown_baseline:entries:none` 这类机器证据展示给用户：
  展示层过滤（不改证据文本，保持指纹稳定）。
- `codes.ts` 的「內」用字顺手修正为「内」。

## 明确不改

- **Host 头校验**：token 走 `Authorization` 且页面 `referrer-policy: no-referrer`，
  在「本机长驻服务」的威胁模型下收益低于误伤（自定义端口、反代、IPv6 字面量）。
- **`computeInputsHash` 不含 adjudications**：preview 与 apply 之间的裁决变化不触发
  stale 是刻意的设计取舍（裁决只影响 claim 过滤，不影响页面内容）。
- **`config` 里的相对路径**：来自本地可信输入，不做工作区外限制。
- **`llm/http.ts` 先读全文再判上限**：已有 timeout 兜底，且上限只用于防误配置。

## 验证

```
corepack pnpm typecheck                     # 0 错误
corepack pnpm check                         # depcruise 0 违规；97 个测试文件 / 542 测试通过；
                                            # 覆盖检查：83 个源文件全部测试可达
corepack pnpm --filter @lintwiki/web build  # dist 产出正常
node tools/spike-package/build-portable.mjs # 便携版 6 个产物
node tools/release/verify-portable.mjs      # 11 项全绿（含 LintWiki.cmd 双击入口、
                                            # GET / 挂载点、幂等前置、删索引重建、路径穿越）
```

新增测试（均为先红后绿，`synthesis-h1` / `lint-suite-s743` / `args` / `plan-view` 等）：

- `packages/core/tests/synthesis-h1.test.ts`：H1 下条目抽取、前言区不抽、端到端 entries 非空；
- `packages/core/tests/lint-suite-s743.test.ts`：行号漂移后 muted 不复活、旧指纹迁移、
  删页收敛、`../sibling` 与 `my%20page` 不误报、越界仍报、基线缺失不双报；
- `packages/core/tests/recovery-wikidir.test.ts`：`wiki` 改名后恢复仍可判定；
- `packages/core/tests/claims-primary-evidence.test.ts`：落库证据与 `claimKey` 一致；
- `apps/cli/tests/args.test.ts`：两种赋值形式、未知标志、空值、布尔带值、位置参数；
- `apps/server/tests/static.test.ts`（+3）：HEAD 200 空正文、缺失脚本 404、nosniff；
- `apps/web/tests/{api,overview,plan-view}.test.ts`：非 JSON 响应、单区块失败保留概览、
  跳过原因与部分失败提示的中文标签。

## 遗留

- 旧格式裁决事件（快照含行号）在行号已漂移时无法恢复抑制，仅同行号有效——已在迁移逻辑注释说明。
- `LintWiki.cmd` 的 `pause` 在 CI/管道下不会等待，`checkRealEntry` 只用其启动路径，
  不验证交互式暂停行为。
