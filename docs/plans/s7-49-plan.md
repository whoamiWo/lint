# S7.49 审计：恢复记录完整性与 HTTP 路由边界

## 背景

对恢复 journal 与 HTTP 入口做聚焦审查，两个只读 reviewer 均给出可复现问题。所有发现先写失败测试，再最小修复。

## 修复表

| 缺陷 | 影响 | 修复 | 测试 |
| --- | --- | --- | --- |
| `packages/core/src/recovery/journal.ts` 的 `loadJournal` 把 JSON 损坏、权限错误与不存在都压成 undefined | markFailed/markCompleted 等误报“找不到记录”，掩盖可抢救的恢复证据 | ENOENT 才返回 undefined；其余错误为 `DB_ERROR`，说明检查恢复 JSON | `packages/core/tests/journal-integrity-s749.test.ts` |
| `packages/core/src/recovery/inspect.ts` 不检查记录内容与请求 runId | `run-A.json` 内写 B 时会返回 B 的状态与清单，误导恢复操作 | runId 不一致返回 `corrupt-journal`，不展示另一份记录的状态 | 同上 |
| `apps/server/src/app.ts` 在错误边界外构造 absolute-form URL | `http://[` 等畸形目标产生未处理拒绝，客户端无受控响应 | 最外层 URL 解析失败返回 400 `CONFIG_INVALID` | `apps/server/tests/http-boundary-s749.test.ts` |
| `apps/server/src/routes.ts` 用 `endsWith('/claims/adjudicate')` 匹配写路由 | `/api/nonexistent/claims/adjudicate` 可触发裁决而非 404 | 精确匹配 `/api/claims/adjudicate` | 同上 |

## 测试与反向验证

修复前新增 2 文件、4 测试全部失败：损坏 journal 报“找不到”、错配 runId 被判 completed、伪路由进入裁决、畸形 URL 抛出 `ERR_INVALID_URL`。

修复后新增测试及恢复/API 既有测试共 16 项通过。临时 stash 四个实现文件、保留测试，4 测试重新失败；恢复后全绿。

## 验证

1. `corepack pnpm typecheck`：通过。
2. `corepack pnpm check`：依赖边界、覆盖映射、**128 文件/629 测试**通过。
3. `corepack pnpm --filter @lintwiki/web build`：47 modules，构建通过。
4. `node tools/spike-package/build-portable.mjs`：自检通过。
5. `node tools/release/verify-portable.mjs`：真实入口、无系统 Node、apply/search、幂等、删索引重建和穿越拒绝全部通过。

## 不做项

- 不为 journal 引入完整 JSON Schema；本阶段修复丢失/错配记录的明确错误语义。
- 未新增依赖，未改裁决或 claimKey；`opencode.exe` 不提交。
