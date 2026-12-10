# S7.173：把「配置写错」与「JSON 写坏」分开报告

## 背景

S7.171 补测时发现的真缺陷：

```ts
// apps/server/src/workspace.ts（修改前）
try {
  return parseConfig(JSON.parse(raw) as unknown);
} catch (error) {
  throw new LintWikiError('CONFIG_INVALID', {
    detailMessage: '配置文件不是合法的 JSON，请修正或恢复 .lintwiki/config.json。',
    cause: error,
  });
}
```

`JSON.parse` 与 `parseConfig` 共用一个 `catch`，于是两种互不相干的问题被合并成一句话：

- JSON 语法错（少逗号、截断）——用户该去看括号。
- 字段不合法（`providers.model` 没填、目录跑出工作区、键名打错）——用户该去看某个字段。

底层信息其实一直是有的：`packages/core/src/config/schema.ts:121` 的 `parseConfig` 已经把
zod 第一个 issue 的 `path` 与 `message` 放进 `details`。问题出在上层把它整个换成了
「不是合法的 JSON」，还给了「修正或恢复」这种让人想删文件重来的建议。

CLI 侧情况不一致，说明这个区分本来就有人想到过，只是没做成一处实现：

- `apps/cli/src/commands/preview.ts` 的 `parseJsonConfig` 只接 `JSON.parse` 的错误，
  `parseConfig` 的错误原样冒泡——**正确**，但只在 preview 一条路径上。
- `apps/cli/src/commands/scan.ts:24` 直接 `parseConfig(JSON.parse(raw))`，
  `JSON.parse` 抛的裸 `SyntaxError` 没有任何包装。

同一个问题三处三种处理，是这次要收掉的真实成本。

## 变更

1. 新增 `packages/core/src/config/load.ts` 的 `parseConfigText(raw, configPath)`：
   - JSON 语法错 → `CONFIG_INVALID`，`details: { configPath, problem: 'json_syntax' }`，
     文案带位置（从 Node 的 `line N column M` / `position N` 里挖，挖不到就说「语法有误」）。
   - 字段不合法 → `CONFIG_INVALID`，`details: { configPath, problem: 'schema', field, reason, issueCount }`，
     文案为「配置项 <field> 不合法：<reason>。」
   - 文案里不放绝对路径，只放相对 `.lintwiki/config.json` 这类稳定说法；绝对路径留在 `details`。
2. `packages/core/src/index.ts` 导出 `parseConfigText`。
3. 三处读文件统一改为调它，删除 `preview.ts` 的 `parseJsonConfig`：
   - `apps/server/src/workspace.ts` → `readConfigFile`
   - `apps/cli/src/commands/preview.ts` → `loadConfigFromWorkspace`
   - `apps/cli/src/commands/scan.ts` → `loadConfigFromWorkspace`

## 验证

- 新增 `packages/core/tests/config-text.test.ts`：两类错误各自的 `problem`、`field`、文案关键词。
- `apps/server/tests/workspace-json-s746.test.ts` 补一条：字段打错时错误消息里出现字段名、
  不出现「JSON」。
- 现有 `workspace-json-s746.test.ts`、`config-error-s752.test.ts` 只断言 `code`，
  文案变化不影响它们。
- `corepack pnpm check`。

## 不做项

- 不改 `parseConfig` 本身。它已经给出了 `path` / `reason`，缺的只是上层没接。
- 不把 zod 的全部 issue 一次性列出来（`issueCount` 足够提示「还有别的错」），
  逐个字段列会让错误面板变成一屏。
- 不动 `ERROR_MESSAGES.CONFIG_INVALID` 的固定文案，`detailMessage` 只是追加在括号里。
