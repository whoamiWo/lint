# S7.31 计划：PowerShell 回退注入修复 + 网络错误静默 + BOM 标题

状态：已完成

## 背景

由 `/review` 审查（`9df7da4..HEAD`）发现，全部实测复现：

1. **高**：`open.ts` 的 PowerShell 回退把路径作为独立 argv 传给 `-Command`。
   PowerShell 会把 `-Command` 后的所有参数用空格**拼成一段脚本文本再解析**——
   含空格的路径（如 `D:\我的 工具\LintWiki-Workspace`，绿色包放置目录常见空格）
   被拆成两个 token，回退在最需要它的时候必失败；
   含 `'`/`;` 的路径会闭合字符串甚至注入命令。
   实测：`powershell.exe -Command Test-Path -LiteralPath C:\Program Files` 报
   `PositionalParameterNotFound`（`Files` 被当成第二个实参）。
2. **中**：`App.tsx` 的 `refresh` catch 只处理 `ApiError`。
   服务未启动时 fetch 抛 `TypeError`，被静默吞掉——界面只显示空列表，用户以为数据丢了。
3. **低**：无 frontmatter 的 BOM 文件，`parseFrontmatter` 返回 `body=原文`（含 `\uFEFF`），
   `extractEntries` 扫描原文首行 `\uFEFF# 标题` 匹配不到一级标题正则，标题退回文件名。
4. **低**：`static.test.ts` 断言冗余；`page-key.test.ts` 残留空行。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/server/src/open.ts` | 新增 `powershellInvoke(path)`：整条命令作为单个 argv 元素，路径单引号包裹并将 `'` 转义为 `''`；注释说明 `-Command` 拼接语义 |
| `apps/server/tests/open.test.ts` | 旧弱断言（`args toContain path`）改为断言完整 argv 形状；新增 2 条：含空格路径不拆分、含 `'` 路径注入被转义 |
| `packages/core/src/synth/local-deterministic.ts` | 入口处剥 BOM，再传给 `parseFrontmatter` 与行扫描 |
| `packages/core/tests/synthesis.test.ts` | 1 条：BOM 无 frontmatter 时标题取一级标题而非文件名 |
| `apps/web/src/error-phase.ts`（新增） | `describeFailure(error)` 纯函数：ApiError 保留 hint/details（PLAN_STALE 覆盖 hint）；TypeError → 「无法连接本地服务」+ 重启提示；其他 → 「操作失败，请重试。」 |
| `apps/web/src/App.tsx` | refresh 与 guard 统一用 `describeFailure`，删除本地 `detailPath` 与两段重复 catch 逻辑 |
| `apps/web/tests/error-phase.test.ts`（新增） | 5 条：网络错误文案、普通异常不误报、ApiError 保留字段、PLAN_STALE 覆盖、缺字段不捏造 |
| `apps/server/tests/static.test.ts` | 删除冗余的 `not.toBe(500)`（`toContain` 已排除） |
| `packages/core/tests/page-key.test.ts` | 删除残留空行 |

## 验证

- 先写失败测试，全部实测失败：
  - `open.test.ts`：`args` 实际是 5 个独立元素而非单条命令串；单引号路径未转义（3 条失败）
  - `synthesis.test.ts`：标题为 `cache` 而非 `缓存决策`
  - `error-phase.test.ts`：模块不存在（导入失败）
- 修复后回滚验证：`git checkout` 分别回退 `open.ts` 与 `local-deterministic.ts`，对应测试重新失败，重新 apply 后恢复全绿。
- 验证链全过：`pnpm typecheck` → `pnpm check`（171 模块 / 644 依赖 0 违规；68 文件 / 402 测试全绿）→ web build → `build-portable` → `verify:portable`。

## 本阶段不做

- 不改 PowerShell 分支失败时抛出的原始错误（保留 explorer.exe 的 ENOENT，用户看到的原因仍指向真正缺失的组件）；
- 不在 `describeFailure` 里区分「离线」与「被防火墙拦截」（浏览器 `TypeError` 无法分辨，文案已给出两种可能）；
- 不改 `parseFrontmatter` 的 `body` 语义（无 frontmatter 时仍为原文），BOM 处理在消费端做最小修复。
