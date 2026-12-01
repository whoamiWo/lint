# S7.26 计划：已接受候选的保真与恢复错误体修复

状态：已完成

## 背景

三个相互关联的问题，都指向「裁决结果在页面与索引里被弄丢」：

1. `renderAcceptedClaim` 给没有句号的文本补「。」。S7.23 已在 `renderEntries` 修过同类问题，
   这里漏了：页面文本与裁决 payload 里的 `claim.text` 不一致，重建索引算出的 claimKey 漂移，
   用户的「已接受」翻回「待裁决」。
2. `repairIndex` 解析条目行的正则要求行尾严格是 `（来源：\`path:line\`）`，
   而「已接受」行带 `· 已接受` 标记，匹配不上——
   删除索引重建后，这些已接受条目从候选列表里直接消失（本轮已实测复现）。
3. `/api/recovery/<run>/recover` 在不可安全恢复时返回 `{ code: 'RECOVERY_UNSAFE', report }`，
   该码不在错误码表里，响应体没有 `message`/`hint`，界面只能显示空白失败提示。
   违反了 codes.ts 自己的契约：「任何面向用户的失败都必须落在一个已定义错误码上」。

## 变更

| 文件 | 内容 |
|---|---|
| `packages/core/src/adjudication/claims.ts` | `renderAcceptedClaim` 不再补句号，文本与裁决逐字一致 |
| `packages/core/src/recovery/repair-index.ts` | 条目行正则兼容 `· 已接受` 后缀 |
| `packages/core/src/errors/codes.ts` | 新增 `RECOVERY_UNSAFE`（409/exit 2，含说明与下一步） |
| `apps/server/src/routes.ts` | recoverRun 改用统一 `fail()`；`fail()` 响应体带上 `hint` |
| `packages/core/tests/claims-lifecycle.test.ts` | 2 条：渲染保真；apply→重建后条目文本一致 |
| `apps/server/tests/recovery-api.test.ts` | 1 条：不可安全恢复返回完整错误体 |

## 验证

- 移除修复分别复现失败：
  - 补句号渲染 → 重建索引文本漂移，断言失败；
  - 正则无 `已接受` 后缀 → 已接受条目重建后整行丢失，断言失败；
  - 旧返回体 → `message`/`hint` 为 undefined，断言失败。
- 修复后 `pnpm check`：165 模块 / 629 依赖 0 违规；64 文件 / 379 测试全绿。

## 本阶段不做

- 不规范化 `\\0` 分隔符写法：apply 与 repair 两侧一致，改了会失效已有键；
- 不在恢复流程里自动丢弃「被人工修改」的文件（当前要求人工核对，符合安全边界）。
