---
name: lintwiki-review
description: 审查 LintWiki 代码变更时使用。包含项目不变量清单（claimKey 稳定性、错误码契约、路径安全、架构边界、文案规范）与验证命令链。
---

# LintWiki 审查清单

本清单来自 S7 阶段审计中真实踩过的坑。审查任何 diff 时逐条核对，不要凭直觉。

## 不变量（改动违反其中任何一条都是「阻断」级问题）

1. **claimKey 稳定性**
   `claimKey = sha256(pageKey + entries + sourcePath + startLine + text)`。
   渲染（render.ts / renderAcceptedClaim）与解析（repairIndex 正则）必须逐字一致。
   禁止：替来源补标点、改行尾格式、改变 claim.text 的任何规范化。
   后果是历史裁决（adjudications.jsonl）全部失效。
2. **错误码契约**
   面向用户的失败必须落在 `packages/core/src/errors/codes.ts` 的 ERROR_CODES 表里，
   message/hint/HTTP status/exit code 四件套齐全。禁止裸 `{code: 'UNKNOWN'}` 或字段缺失的返回体。
   历史缺陷：RECOVERY_UNSAFE 不在表里，界面只能显示空白失败提示（S7.26）。
3. **路径与命令安全**
   - 拼接文件路径必须经 `isWithinPath`（packages/core/src/fs/path-guard.ts）
   - 用户输入（pageKey、URL 参数、文件名）不得拼进 shell 命令字符串；
     Windows 上绝不用 `cmd.exe` 传路径（cmd 会展开 %VAR%、^、!）
   - 静态资源分支免 token：其异常不得逃出请求处理器（S7.30 教训：EISDIR 直接杀掉进程）
4. **索引重建保真**
   repairIndex 必须能从 Markdown 完整还原 entries claims（含「· 已接受」行）。
   新增行尾标记时两侧正则都要改，否则删索引重建后条目消失（S7.26）。
5. **架构边界（depcruise 强约束）**
   core 不得依赖 apps/storage 实现；web 不得依赖 Node API（fs/path/http）；
   llm 只能依赖 core 的 ports/claims/synth，不得依赖编排模块（plan/apply/lint/slice）。
6. **用户可见文案**
   不出现规则 ID、fingerprint、claimKey 等内部概念；错误码文案遵守
   「说清发生了什么 + 下一步做什么」两段式。
7. **测试纪律**
   修复必须先写失败测试，且通过「移除修复→测试失败」验证。
   拒绝空转测试（stub 不记录调用、断言不触及真正分支）。
8. **BOM / CRLF**
   Windows 文件常见 BOM（S7.29 教训：frontmatter 整体丢失）；
   行号偏移必须逐行处理 CRLF（S7.22 教训：SOURCE_MISSING 报错位）。

## 验证命令链（审查完成后确认）

```bash
corepack pnpm typecheck
corepack pnpm check              # typecheck + depcruise + vitest
corepack pnpm --filter @lintwiki/web build
node tools/spike-package/build-portable.mjs
node tools/release/verify-portable.mjs
```

任何一项不过，审查结论只能是「不通过」。

## 审查输出格式

- 阻断级：会导致数据丢失、进程崩溃、裁决失效 → 必须阻止合并
- 高：用户可见但可绕过 → 建议修复后再合并
- 中：行为偏差但后果可接受 → 记录，下一迭代修
- 低：风格/可读性 → 不阻塞，可顺手改

只报告真实问题；一切正常就明确说「未发现问题」并列出检查维度。
