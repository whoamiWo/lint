# S7.180 计划：失败日志留存与偶发判定

## 背景

S7.179 首次跑 `pnpm check` 时出现过一次 `Tests 1 failed | 831 passed (832)`，随后 3 次 vitest + 3 次 check 全部 832 绿。失败无法归因的唯一原因不是「不可复现」，而是**失败详情没有被保存**——终端输出被 grep 管道消费掉了。

同类问题对普通用户也有代价：项目已经修过多起 Windows 文件句柄偶发（`maxRetries` 兜底），但每次偶发都只能靠猜。

## 目标

1. `pnpm check` 的 vitest 步骤失败时，把完整输出落到 `logs/vitest-fail-<时间戳>.log`（gitignored），并在终端打印日志路径与复现命令。
2. 首次失败后自动重跑一次，把第二次结果写进同一份日志，明确标注「偶发（重跑通过）」或「稳定失败（重跑仍失败）」。
3. 退出码语义不变：首次失败即失败，重跑通过**不**把 check 变成成功——偶发也是缺陷，不能靠重试掩盖。
4. 成功时不写文件、不打印多余内容。

## 非目标

- 不做自动重试直到通过。
- 不引入新的依赖（用 `node:child_process` + `node:fs`）。
- 不改 `pnpm test`（开发者要的就是原样 `vitest run`）。

## 实现

新增 `tools/release/run-vitest.mjs`：

- 用 `spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...args])`，避免 Windows `.cmd` 与 shell 转义问题。
- 输出边转发到 stdout/stderr，边累积到内存。
- 首次退出码为 0：直接 `process.exit(0)`。
- 首次非 0：重跑一次（不再转发输出，只累积），写日志，打印：

```
测试失败。日志：logs/vitest-fail-2026-12-10T12-30-00.log
复现：corepack pnpm exec vitest run <首个失败文件>
判定：偶发（重跑通过）/ 稳定失败（重跑仍失败）
```

- 日志含两段完整输出、两次退出码、时间戳、Node 版本、平台。

`package.json` 的 `check` 最后一步改为 `node tools/release/run-vitest.mjs`。

`.gitignore` 加 `logs/`。

## 验证

1. 人为把某个断言改错，跑 `pnpm check`：确认日志生成、路径打印、判定为「稳定失败」、退出码非 0。
2. 人为造一个只在第一次失败的用例（模块级计数器），确认判定为「偶发（重跑通过）」且退出码仍非 0。
3. 还原改动，跑 `pnpm check`：832 测试全绿，`logs/` 无新文件。
