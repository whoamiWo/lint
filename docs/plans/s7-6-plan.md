# S7.6 恢复索引重建与 apply 部分成功语义

状态：执行中

## 目标

把「可识别但不可恢复」补成「可安全恢复」，并把 apply 的失败语义从抛异常改成结构化部分成功。

```text
apply
  A 写入文件（失败 → 抛错 + journal failed_recoverable）
  B 更新索引（失败 → partialFailure(stage=index) + requiresDoctor）
  C 全库 L0 Lint（失败 → partialFailure(stage=lint) + requiresDoctor）
  D journal completed

doctor --run <id> --recover
  1 inspect：所有文件必须是 afterHash
  2 重建 sources / pages / blocks 索引
  3 重跑全库 L0 Lint（含裁决过滤）
  4 journal → recovered
```

## 交付物

| 模块 | 内容 |
|---|---|
| `core/src/lint/run-suite.ts` | 从 apply 抽出的全库 L0 Lint 编排，apply 与 doctor 共用 |
| `core/src/recovery/repair-index.ts` | 不碰 Markdown，只重建 sourced/pages/blocks 索引 |
| `core/src/apply/apply-plan.ts` | 分阶段执行 + `partialFailure` / `requiresDoctor` |
| `apps/cli/src/commands/doctor.ts` | `--recover` 接入索引重建与 Lint |
| `apps/cli/src/commands/apply.ts` | 部分成功时明确提示“文件已写入，索引未完成” |
| 测试 | 索引失败、Lint 失败、恢复重建、禁止不安全恢复 |

## apply 结果结构

```ts
interface ApplyPlanResult {
  planId: string;
  writtenFiles: string[];
  skippedPages: { pageKey: string; reason: string }[];
  issues: { created: number; reopened: number; resolved: number };
  indexUpdated: boolean;
  lintUpdated: boolean;
  recoveryStatus: 'completed' | 'failed_recoverable';
  requiresDoctor: boolean;
  partialFailure?: { stage: 'index' | 'lint'; message: string };
}
```

规则：

- 文件写入阶段失败：抛错，journal 标记 `failed_recoverable`。
- 索引阶段失败：不抛错，`indexUpdated=false`、`requiresDoctor=true`。
- Lint 阶段失败：不抛错，`lintUpdated=false`、`requiresDoctor=true`。
- 全部成功：`indexUpdated=true`、`lintUpdated=true`、`recoveryStatus=completed`。

## 索引重建规则

`sources`：

- 扫描 sources 目录；
- 能映射的写入 pageKey；
- 映射失败的写 `pageKey=null`；
- 磁盘上已不存在的来源从索引删除（不删 Wiki 页面）。

`pages` / `blocks`：

- 扫描 wiki 目录下所有 `*.md`；
- pageKey 由相对路径去扩展名得到；
- 页面内容 hash 写入 `pages.content_hash`；
- 页面内每个自动区块的内容 hash 写入 `blocks`；
- 不修改任何 Markdown 字节。

## doctor --recover 规则

1. 无 `--run` 拒绝。
2. `inspect` 结果必须是 `recoverable`（全部文件为 afterHash，无临时文件，无越界路径）。
3. 否则拒绝并返回非零，且不修改任何文件。
4. 恢复顺序：重建索引 → 重跑 Lint → 标记 `recovered`。
5. 恢复失败时保留 `failed_recoverable`，输出失败阶段。

## 验收标准

1. apply 时索引失败：文件已写入、`indexUpdated=false`、`requiresDoctor=true`，CLI 明确提示不要重复 apply。
2. apply 时 Lint 失败：`lintUpdated=false`，文件与索引均保留。
3. 文件写入失败仍抛错，journal 为 `failed_recoverable`。
4. `doctor --recover` 成功后，`sources`、`pages`、`blocks` 与磁盘一致。
5. 恢复后断链等问题重新出现在问题列表中。
6. 文件被人工修改时 `--recover` 拒绝，Markdown 不变。
7. `doctor` 默认只读。
8. `pnpm check` 全绿，S0–S7.5 不回归。

## 实际结果（第一轮）

- 新增 `runLintSuite`，apply 与 doctor 共用全库 L0 Lint。
- apply 拆为“文件写入 → 索引更新 → Lint”三阶段，后两阶段失败降级为结构化 partialFailure。
- `ApplyPlanResult` 增加 `indexUpdated`、`lintUpdated`、`recoveryStatus`、`requiresDoctor`、`partialFailure`。
- 新增 `repairIndex`：从 Markdown 重建 Source/Page/Block 派生索引，不修改 Markdown。
- `doctor --recover` 在全部文件为 afterHash 时重建索引、重跑 Lint、标记 `recovered`。
- 验证：**118 模块 / 387 依赖，0 违规，36 文件 / 220 测试全绿**。

## 尚未完成

- 已补齐索引阶段与 Lint 阶段的失败注入测试（`apply-partial.test.ts`）：返回结构化 partialFailure 并要求 doctor。
- 不做自动 Markdown 回滚、不多进程 journal 锁、不接入 Web UI。
