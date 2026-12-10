# S7.182 计划：冲突不得被 apply 静默清除

## 取证（可复现，绿色包实测）

工作区 `directory` 策略，来源 `sources/a.md` 内容 `- 版本 v1`，preview + apply 后页面生成：

```
<!-- wiki:auto:start key=entries -->
- 版本 v1（来源：`a.md:3`）
<!-- wiki:auto:end key=entries -->
```

基线 `blocks.entries.content_hash = f9dfbf24…`（生成内容）。

1. 手改页面这一行 → `- 版本 v1（我手改的）（来源：`a.md:3`）`
2. 改来源 → `- 版本 v3`
3. `preview` → `冲突 1`，区块 `entries:conflict` ✓
4. 记录基线：`entries:f9dfbf24`
5. `apply` → 「没有写入任何文件…跳过 1 个页面（conflict）」 ✓
6. **apply 之后重新查基线：`entries:8e019b9c`**（手改内容的 hash）
7. 再 `preview` → `更新 1`，区块 `entries:write`，不再冲突

第 6 步即缺陷：**apply 拒绝了写入，却把用户手改的内容记成了基线**。后果是一次来源更新就会直接覆盖手改内容，且不再有任何冲突提示。

## 根因

`packages/core/src/apply/apply-plan.ts` 阶段 B 每次都调用 `repairIndex({ config, store, baseDir })`，而 `packages/core/src/recovery/repair-index.ts:111-124` 按**磁盘上的当前 Markdown** 重建 pages / blocks / provenance / claims：

```
await options.store.upsertBlock({ pageKey, blockKey: span.key, contentHash: sha256(content) });
```

`content` 取自磁盘页面当前内容，对冲突页来说正是用户手改后的内容，于是基线被覆盖。

代码里已经有同类意识（`apply-plan.ts:238` 的注释「repairIndex 描述磁盘，不等于来源已经写入 Wiki」），并对 **sources** 做了回滚——但 **blocks 没有回滚**，于是冲突页在最关键的那张表上仍然被静默采纳。

这违反项目不变量：冲突不得自动裁决，手改内容不得被覆盖。

## 实现

`apply-plan.ts` 阶段 B，在 `repairIndex` 之前对冲突页做基线快照，之后恢复：

- 冲突判定与已有的 sources 回滚完全一致：`page.action === 'conflict'` 或 `(page.action === 'skipped' && page.reason === 'conflict')`。
- `const beforeBlocks = new Map<string, BlockSnapshot[]>()`，逐页 `await store.listBlocks(pageKey)`。
- `repairIndex(...)` 之后：先 `store.reconcileBlocks?.(pageKey, keys)` 把区块集合收敛回快照（清除 repair 新建的 key），再对每个快照区块 `store.upsertBlock(block)` 写回原 hash。
- 快照为空（页面从未 apply 成功过）时，`reconcileBlocks(pageKey, [])` 清空，等价于「没有基线」→ 后续判定为 `unknown_baseline`，仍然拒写。
- 其余页面不受影响：repairIndex 的收益（索引丢失后自愈）保持不变。

## 文案（同属「承诺做不到的事」）

一旦基线不再被静默采纳，`AUTO_BLOCK_CONFLICT.hint` 里「选择以你的修改为新的基线」就完全无从执行，且实测「手动合并」也有真实约束：

- 手改保留生成后缀、来源行号不变时，把来源改成同样文字 → `noop`，冲突解除（实测可行）。
- 只要格式不同（例如自己加说明、或来源行号变化导致 `（来源：a.md:5）`）→ **永远 conflict**。

因此两处文案改为可执行的说法，并明确格式约束：

- `packages/core/src/lint/rules.ts` 的 `AUTO_BLOCK_CONFLICT.hint`
- `packages/core/src/errors/codes.ts` 的 `BLOCK_CONFLICT` message

文案：`想保留这次修改：把 sources 里对应的行改成与页面完全一致（含「（来源：…）」后缀、行号不变）后重新预览；想放弃修改：把页面自动区域恢复成上次生成的内容。`

## 测试

新增 `packages/core/tests/apply-conflict-baseline.test.ts`：

1. 建页面后手改区块 + 改来源 → preview 判 conflict。
2. apply（应跳过）后 `store.listBlocks(pageKey)` 的 `contentHash` 与 apply 前**完全一致**。
3. apply 后再次 preview 仍判 conflict（不因 apply 而消失）。
4. 非冲突页在 apply 后基线**照常更新**（不能把修复做成「谁都不更新」）。
5. 页面从未 apply 成功过（基线为空）时，冲突后基线仍为空。

## 验证

- `corepack pnpm exec vitest run packages/core/tests/apply-conflict-baseline.test.ts`
- 反向验证：注释掉 blocks 恢复代码 → 第 2、3、5 条变红。
- 绿色包重跑取证序列：第 6 步基线应保持 `f9dfbf24`，第 7 步仍 `conflict`。
- `corepack pnpm check` 全绿。

## 追加：claims 同样被污染（已修）

修复 blocks 之后同族检查发现：`repair-index.ts:151-186` 还会按磁盘 entries 重建 claims
（`upsertClaims(pageKey, 'entries', claims, { replace: true })`）。冲突页被手改时贴进来的
`（来源：x.md:9）` 行会被当成真实结论写进 `claims` 表，并参与 `CLAIM_CONFLICT` 分组；
手改删掉的条目则会从索引里消失。

处理：与 blocks 一起快照 `listClaims(pageKey)`，repair 之后按 blockKey 分组 `replace` 还原，
`entries` 即使还原为空也执行 replace（否则伪条目会残留）。

验证：新增用例「冲突页的 claims 也不会被手改内容污染」——修复前 `fake.md` 出现在 claims，
修复后通过；反向验证禁用还原循环 → 该用例变红。全量 842 绿。
