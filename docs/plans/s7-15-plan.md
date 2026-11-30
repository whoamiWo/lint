# S7.15 计划：规则表与实现 100% 一致

状态：已完成第一轮

## 背景

`CLAIM_LOW_EVIDENCE` 已在规则表声明（L2 / info），但从未触发。这是最后一处"声明与实现不符"。

## 语义定义

"证据不足"的可判定信号是**置信度缺失或偏低**：

```text
confidence === null   → 模型没给置信度，等同于"未知"
confidence <  0.5     → 模型自己都认为不可靠
```

本地确定性抽取固定 `confidence = 1`，永远不会触发。

## 交付物

| 模块 | 内容 |
|---|---|
| `core/src/lint/run-suite.ts` | 由落库 Claim 派生 CLAIM_LOW_EVIDENCE |
| `core/src/lint/rules.ts` | hint 补充"置信度"表述 |
| 测试 | 触发、不触发、修好后自动 resolved、规则表一致性 |

## 规则表一致性护栏

新增元测试：读取规则表所有 ruleId，断言每个 id 在 trigger 模块源码中出现。
这样"新增规则但忘了接线"会在测试里立刻失败，而不是靠人工审查。

## 验收标准

1. 本地确定性 Claim（confidence 1）不触发。
2. confidence 为 null 或 < 0.5 的 Claim 触发 info 级问题。
3. Claim 被替换为高置信度后问题自动 resolved。
4. 元测试断言 LINT_RULES 的每个 id 都有触发入口。
5. `pnpm check` 全绿，S0–S7.14 不回归。

## 本阶段不做

- 不引入"证据条数"字段（当前每条 Claim 只有一条证据，无可区分度）。
- 不把该规则升级为 warning（它不阻塞，只提示）。

## 实际结果

- `CLAIM_LOW_EVIDENCE` 真正触发：confidence 为 null 或 < 0.5 时产生 info 级问题。
- 置信度补全后同 claimKey 覆盖，问题自动 resolved。
- 规则表一致性护栏（元测试）当场抓到**第二处规则债**：`PLAN_STALE`。
- `PLAN_STALE` 确认是 apply 错误码（409 / 退出码 2），不是 Lint 问题，已从规则表移除并在源码注释说明原因。
- 规则表从 11 条降为 10 条：L0 8 条 + L2 2 条，且全部有真实触发入口。
- 实测：apply 后出现「[提示] a · claims:4 — 这条结论的证据较少」，issues JSON 为 `CLAIM_LOW_EVIDENCE info open a.md:4`。
- 验证：**53 文件 / 292 测试全绿**。

## 结论

规则表里不再存在"声明但从不触发"的条目。
