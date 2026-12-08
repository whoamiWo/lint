# S7.143：doctor 恢复操作的 JSON 输出

## 背景

`doctor --run <id> --recover --json` 与 `--mark-completed --json` 绕过已有 inspect JSON 分支后输出中文文本，使 `--json` 无法供脚本解析。恢复本身已成功，问题在机器可读输出契约。

## 变更

- `apps/cli/src/commands/doctor.ts`：恢复成功与人工收口成功输出 JSON；已完成记录重试也保持 JSON。
- `apps/cli/tests/doctor.test.ts`：实际恢复后只输出可解析 JSON，记录状态仍为 recovered。

## 验证

- 修复前及移除修复后：新增回归抛 `Unexpected token '恢', "恢复完成：run-j"... is not valid JSON`。
- doctor 9 测试通过；全量 158 文件、732 测试通过。
- `corepack pnpm typecheck`、Web 构建、便携包构建与干净环境验证通过。

## 不做项

- 不修改恢复策略、Markdown、状态机或普通文本输出。
