---
description: 启动一个 S7 风格的阶段化审计（分析→失败测试→修复→验证→提交）
argument-hint: "[目标区域]"
---

对目标区域做一次完整审计并交付修复。目标：${@:-下一个未覆盖区域，按依赖图顺序推进}。

流程必须严格执行，每一步都有产物：

1. **分析**：用 rg/grep/read 找到具体代码位置，说明「为什么这是缺陷」。不允许泛泛而谈。
2. **失败测试**：先写测试并运行，确认它**确实失败**（把输出贴出来），不接受空转测试。
3. **修复**：最小变更解决问题。测试通过后再做一次「移除修复→测试失败」验证。
4. **验证**：按顺序跑——
   - `corepack pnpm typecheck`
   - `corepack pnpm check`
   - `corepack pnpm --filter @lintwiki/web build`
   - `node tools/spike-package/build-portable.mjs`
   - `node tools/release/verify-portable.mjs`
5. **提交**：`git add -A && git commit`，信息含阶段号（S7.N）+ 真实命令结果；然后 `git push`。
6. **文档**：写 `docs/plans/s7-N-plan.md`，含背景、变更表、验证、不做项。

约束：
- 只用 corepack pnpm，不用裸 pnpm
- 不安装新依赖（jsdom/@testing-library 等），单测只用 vitest + 现有工具
- Web 层测试只覆盖纯逻辑（无需 DOM）
- Bash 里处理多行替换优先用 edit 工具，避免 shell 引号吃掉反斜杠
