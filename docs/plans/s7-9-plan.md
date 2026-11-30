# S7.9 计划：来源追溯（Block Provenance）与 Claim 落库

状态：已完成第一轮

## 目标

补上产品承诺的最后一块数据缺口：能回答"这段内容谁生成的、什么时候、基于哪个来源的哪一行"。

```text
apply 时
  → 每个自动区块记录 provenance
  → 每个条目记录 claim + evidence
  → 页面详情可查
  → UI 显示生成来源与出处
```

## 交付物

| 模块 | 内容 |
|---|---|
| `storage/src/schema.ts` | v4：`block_provenance`、`claims` |
| `storage/src/store.ts` | provenance / claims 读写 |
| `core/src/plan/types.ts` | plan 携带 claims |
| `core/src/plan/build-plan.ts` | 生成 claims |
| `core/src/apply/apply-plan.ts` | 落库 provenance 与 claims |
| `apps/server/src/routes.ts` | 页面详情返回 provenance + claims |
| `apps/web/src/components/PageDetail.tsx` | 展示生成方式与出处 |

## 数据模型

```sql
block_provenance(
  page_key, block_key,
  provider, model, prompt_version,
  input_hash, input_tokens, output_tokens,
  estimated_cost_usd, generated_at
) PRIMARY KEY (page_key, block_key)

claims(
  claim_key PRIMARY KEY,
  page_key, block_key,
  text, source_path, start_line, end_line,
  provider, source_hash, confidence, created_at
)
```

原则：

- 全部是可重建派生数据，删除 SQLite 不丢内容。
- `claim_key` 由内容与位置决定，重复 apply 不产生重复行。
- provenance 记录真实执行者：本地路径为 `local-deterministic`、`model=null`、`cost=0`。

## 验收标准

1. apply 后每个写入区块都有 provenance。
2. 每个生成条目都有对应 claim，含来源路径与行号。
3. 重复 apply 不产生重复 claim。
4. 页面详情 API 返回 provenance 与 claims。
5. UI 页面详情显示生成方式、时间与条目出处。
6. `pnpm check` 与 Web build 全绿，S0–S7.8 不回归。

## 实际结果

- schema 升至 v4，新增 `block_provenance`、`claims`。
- apply 为每个自动区块落 provenance，为每个确定性生成条目落 claim/evidence。
- doctor repair-index 可从当前 Markdown 区块重新重建 provenance 与 claims。
- 页面详情 API 返回 provenance 与 claims。
- Web PageDetail 显示生成方式、model、时间、成本和条目出处。
- 验证：**129 模块 / 434 依赖，0 违规，42 文件 / 237 测试全绿**；Web build 通过。

## 当前限制

- 远端模型 provenance 结构已支持，但当前默认页面 apply 仍是 local-deterministic。
- Claim 尚未提供独立裁决 UI，暂以页面详情和来源定位展示。

## 本阶段不做

- 不做远端模型的真实 provenance 联调（结构已支持）。
- 不做 Claim 的裁决 UI（属于后续）。
- 不改变 Markdown 唯一真源与增量编译模型。
