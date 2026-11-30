# S7.14 计划：Claim 冲突持久化、可视化与裁决闭环

状态：已完成第一轮

## 背景

- `detectConflicts` 只在 CLI extract 输出，生命周期为一次命令。
- `claims` 表缺 `subject/predicate/object`，冲突无法基于持久化数据计算。
- `CLAIM_CONFLICT` 规则已声明但从未触发，违反"规则表—实现一一对应"（P0-3）。

## 设计

```text
extract --persist
  → claims 落库（含 subject/predicate/object）
  → 冲突组 = (pageKey, subject, predicate) 分组，object 去重 ≥ 2
  → 已驳回 Claim 不参与分组
  → CLAIM_CONFLICT 真正进入 LintIssue
  → Web 面板选「以这条为准」
  → accept 胜方（带 payload）+ reject 负方
  → 冲突组消失，下次 Lint 自动 resolve
```

## 交付物

| 模块 | 内容 |
|---|---|
| `storage/src/schema.ts` | v5：claims 增加 subject/predicate/object |
| `core/src/claims/conflicts-db.ts` | 基于 ClaimRecord 的冲突计算 |
| `core/src/lint/run-suite.ts` | CLAIM_CONFLICT 触发，非驳回集合计算 |
| `apps/server/src/routes.ts` | `GET /api/conflicts`、`POST /api/conflicts/adjudicate` |
| `apps/web` | 冲突面板：分组 + 证据 + 「以这条为准」 |
| `apps/cli` | `conflicts list / resolve` 与 Web 一致 |
| 测试 | 冲突计算、驳回收敛、Lint 生命周期、API、CLI |

## 验收标准

1. 同一 (subject, predicate) 且 object 不同的两条候选产生一个冲突组。
2. object 相同不冲突；空 subject/predicate 不参与分组。
3. 驳回一侧后冲突组消失。
4. Lint 触发 CLAIM_CONFLICT，指纹稳定；裁决后再次 Lint 自动 resolve。
5. 裁决 append accept/reject 事件，不删除 Claim 记录。
6. API 与 CLI 输出一致。
7. `pnpm check` 全绿，S0–S7.13 不回归。

## 本阶段不做

- 不自动裁决冲突。
- 不做页面级 content 之间的冲突检测（仅候选层）。
- 不做合并文本编辑 UI。

## 实际结果

- schema v5：`claims` 增加 `subject/predicate/object`，旧行默认空串不参与分组。
- 新增 `computeStoredConflicts`：基于落库 Claim 计算，排除已驳回。
- `CLAIM_CONFLICT` 规则真正触发（L2 / warning），指纹以 conflictKey 为证据，保证稳定。
- 裁决后冲突组消失，下一次 Lint 通过 `resolveMissingIssues` 自动 resolved，无需额外状态机。
- 新增 `GET /api/conflicts`、`POST /api/conflicts/adjudicate`。
- 新增 `conflicts list/resolve` CLI。
- Web 新增琥珀色冲突面板：「以这条为准」即接受胜方、驳回其余。
- 修复路由前缀过宽导致 `/api/conflicts/adjudicate` 被 issue 处理器抢占的问题。
- 实测：冲突进问题列表（warning/open）→ 裁决 → 再 apply → 已解决 1 条。
- 验证：**146 模块 / 537 依赖，0 违规，52 文件 / 287 测试全绿**；Web build 通过。
