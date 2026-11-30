# ADR-002：裁决真源为 JSONL 追加日志，SQLite 可删可重建

- 状态：已接受

## 决策

| 数据类型 | 真源位置 | 是否可重建 |
|---|---|---|
| 页面内容 | `wiki/*.md` | 不可重建，用户资产 |
| 人工裁决、静音、问题状态 | `.lintwiki/adjudications.jsonl` | 追加只写，不修改历史行 |
| 自动区块基线 | `.lintwiki/baselines/<pageKey>/<blockKey>.md` | 不可重建（是用户接受过的内容快照） |
| 索引、扫描结果、依赖图、issue 派生状态 | `.lintwiki/index.sqlite` | **可完全删除后重建** |

SQLite 中的裁决相关表只是 JSONL 的物化视图，重建时由 JSONL 重放。

## 理由

1. 原计划同时承诺「索引可删除重建」与「裁决状态存 SQLite」，两者互斥：删库会让用户静音的数百条问题全部复活、裁决失效。
2. 裁决是用户的判断，属于不可再生数据，不能放在"可随意删除"的存储里。
3. JSONL 天然可 diff、可 Git、可人手编辑、可导出、可增量追加，不依赖数据库工具。
4. 普通用户视角：整个 `.lintwiki/` 可备份/迁移，不需要 SQLite 客户端。

## 事件格式

每行一条独立 JSON，字段固定：`id`、`targetType`（issue/claim/conflict）、`targetKey`、`decision`（accept/reject/merge/defer/mute）、`actor`（本地用户名）、`note`、`evidenceSnapshotHash`、`createdAt`。

- 只追加，不更新、不删除行。
- 同一 target 多次裁决以最后一条为准，历史保留。
- `evidenceSnapshotHash` 用于判断证据是否变化：未变则不再提示，变化则重新打开并标注"证据已更新"。

## 后果

- 需要实现「从 JSONL 重放 → 更新 SQLite 视图」的启动/修复流程。
- 需要处理日志膨胀：按自然月分片 `adjudications-YYYY-MM.jsonl`，读取时按时间倒序合并。
- `doctor` 必须校验三方一致性：页面区块、JSONL、SQLite 视图。
- 用户误删 JSONL 会丢裁决，因此首次启动时提示"该目录建议纳入 Git 或备份"，并在 UI 提供导出按钮。

## 验证

- 删除 `index.sqlite` 后 `doctor --rebuild`，全部静音与裁决状态恢复。
- 重复提交同一裁决不产生重复生效事件（幂等由 `id` 保证）。
- 修改被驳回主张的证据原文后，该 issue 重新打开，并在 UI 标注证据变化。
