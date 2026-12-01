# S7.23 计划：候选结论生命周期与渲染保真

状态：已完成

## 背景：三个关联缺陷

审计存储层时发现 `upsertClaims` 是**只增不删**的，逐层展开后牵出三个问题：

### 1. 条目文本变化后旧 claim 永久滞留

`upsertClaims` 用 `INSERT ... ON CONFLICT` 写入，从不删除。条目文本一改，claimKey 就变，
旧行留在库里：候选列表出现重复的「幽灵结论」，冲突检测也会拿已不存在的条目参与分组。

### 2. 条目清空后 claims 不清理

`applyPlan` 只在 `claims.length > 0` 时才写库。把 entries 区块改成空之后，旧 claim 一直留着。
实测：把列表改成段落文本后 `listClaims('a')` 仍返回旧条目。

### 3. 渲染补句号导致索引重建后 claimKey 漂移

`renderEntries` 会给没有结束标点的条目补一个「。」，而 `applyPlan` 用**来源文本**算 claimKey，
`repairIndex` 用**页面文本**反推 claimKey。来源 `- 使用 Redis 缓存`（无句号）时：

```text
apply:  key = sha256(pageKey \0 entries \0 a.md \0 4 \0 "使用 Redis 缓存")
repair: key = sha256(pageKey \0 entries \0 a.md \0 4 \0 "使用 Redis 缓存。")
```

两个 key 不同，索引重建后基于 claimKey 的裁决记录对不上——而「索引可丢弃重建」正是文档承诺。

## 变更

| 文件 | 内容 |
|---|---|
| `packages/core/src/ports/store.ts` | `upsertClaims` 增加可选 `{ replace?: boolean }` |
| `packages/storage/src/store.ts` | `replace` 时删除该 `(pageKey, blockKey)` 下不在本次集合里的旧记录 |
| `packages/core/src/apply/apply-plan.ts` | entries 区块固定用 `replace: true`，且不再跳过空集合（清空即删除） |
| `packages/core/src/recovery/repair-index.ts` | entries 按页面内容收敛（`replace: true`），`claims` 候选区块保持不动 |
| `packages/core/src/page/render.ts` | `renderEntries` 不再补结束标点，页面与来源逐字一致 |
| 测试 | 新增 `claims-lifecycle.test.ts` 3 条；`plan.test.ts` 断言改为不补句号的渲染 |

## 关键决策

- **replace 只作用于单个 `(pageKey, blockKey)`**：entries 以页面为准收敛，`persist` 写入的候选区块继续追加，
  两者不能互相清空。
- **选择「渲染不补句号」而不是「key 规范化」**：后者会让所有已有 claimKey 变化，
  进而让 `adjudications.jsonl` 里的历史裁决全部失效；前者只影响未来渲染，且页面文本更忠实于来源。
  （尝试过用规范化文本重算 key，意识到会破坏历史裁决后放弃。）
- 索引重建只在 `entries` 上做删除：`claims` 区块来自 `extract --persist`，无法从页面反推，
  删除会丢失候选。

## 验证

1. 条目文本修改 → `listClaims` 只剩新文本 ✅
2. entries 清空 → `listClaims` 为空 ✅
3. 同库重建 → 幽灵 entries 记录被收敛，persist 候选保留 ✅
4. 渲染不补句号后，`plan` 的冲突判定测试同步更新并通过 ✅
5. `pnpm check`：164 模块 / 621 依赖 0 违规；63 文件 / 369 测试全绿 ✅
6. 绿色包打包与 `verify:portable` 全通过 ✅

## 已知影响

- 新建页面的条目不再自动补「。」，与来源文本逐字一致；已有页面的旧内容不变，
  除非对应来源发生变化后重新生成。

## 本阶段不做

- 不为 `claims` 候选区块做跨来源收敛（多来源 persist 时追加是当前的安全选择）；
- 不改 `renderAcceptedClaim` 的展示标记（它带「 · 已接受」，不从页面反推）。
