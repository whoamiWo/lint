---
description: 审查当前 git diff（或指定范围），对照 LintWiki 项目不变量
argument-hint: "[范围 或 关注点]"
---

审查变更并产出逐条结论。范围：${@:-工作区未提交的全部变更（git diff HEAD）}。

按以下顺序执行：

1. 用 git 取得范围：优先 `git diff HEAD --stat` + `git diff HEAD`；若参数是提交哈希或分支范围（如 `a0d1380..HEAD`），改用 `git diff <参数>`；若参数是文件路径，只审这些文件。
2. 逐文件核对不变量（详见 .pi/skills/lintwiki-review/SKILL.md，关键条目先记在心里）：
   - claimKey 稳定性：渲染/解析改动不得改变 claim 文本形态（不补标点、行尾「· 已接受」兼容）
   - 错误码契约：面向用户的失败必须落在 packages/core/src/errors/codes.ts 的表里，message 与 hint 齐全
   - 路径安全：拼接文件路径必须经 isWithinPath；用户输入不得进入 shell 命令字符串
   - 架构边界：core 不依赖 apps/storage 实现；web 不依赖 Node API（depcruise 必须通过）
   - 用户可见文案不出现规则 ID、工程术语
3. 对每个问题给出：文件:行号 → 后果 → 建议修复 → 严重度（阻断/高/中/低）。
4. 若一切正常，明确说「未发现问题」并说明检查了哪些维度；不要为凑数而报。
5. 不要直接改代码，只给审查结论。

收尾：运行 `corepack pnpm typecheck` 确认变更类型层面可过（只报告结果，不尝试修复）。
