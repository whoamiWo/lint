# S7.139：历史查询条数边界

## 背景

`listRuns(limit)` 与 `listPlans(limit)` 把调用方参数直接交给 SQLite。零、负数、小数或非有限数会抛出裸 SQLite 错误，或产生与查询条数约定不符的空结果，破坏统一的 `LintWikiError` 契约。

## 变更

- 两个历史查询均要求 limit 为正整数。
- 非法参数在访问 SQLite 前抛 `CONFIG_INVALID`，details 保留 operation 与 limit。
- 回归覆盖运行历史和计划历史的非法 limit。

## 验证

- 修复前 `listRuns(0)` 返回空数组，`listPlans(1.5)` 抛裸 `ERR_SQLITE_ERROR`。
- 移除修复后 2 个回归均失败，恢复后通过；合法 `limit=1` 保持可用。
- `corepack pnpm check` 通过：155 个测试文件、727 个测试，类型、依赖边界与覆盖映射通过。
- Web 构建、便携包构建及干净环境验证全部通过。

## 不做项

- 不修改现有固定上限调用方，不增加历史分页协议。
