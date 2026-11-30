# S7.10 计划：远端授权摄取与候选持久化

状态：已完成第一轮

## 目标

把远端 Provider 接入“摄取时合成”闭环，但不改变默认本地路径，也不允许模型直接改写 Wiki。

```text
extract --source <path>
  → 默认只读本地确定性抽取

extract --source <path> --allow-remote --persist
  → 授权范围/成本可见
  → 调用远端 Provider
  → 结构与 Evidence 校验
  → Claim/Provenance 落 SQLite
  → 输出冲突候选
  → 不写 Wiki Markdown
```

## 交付物

| 模块 | 内容 |
|---|---|
| `apps/cli/src/commands/extract.ts` | `--persist`，保存候选 Claim 与 provenance |
| `packages/core/src/claims/persist.ts` | 抽取结果到 StorePort 的持久化编排 |
| `packages/core/src/ports/store.ts` | Claim/provenance 查询与幂等写入边界完善 |
| `apps/server/src/routes.ts` | 页面/来源候选查询保持只读 |
| 测试 | 远端授权、回退、持久化、重复、无证据丢弃 |

## 安全规则

1. 未传 `--allow-remote`：不得调用任何远端 HTTP。
2. `--persist` 不等于写 Markdown，只写 SQLite 派生索引。
3. Provider 返回的 Claim 必须经过 schema、路径、行号、quote 校验。
4. Evidence 无法定位时不落库。
5. 远端失败回退 local 时，`fallbackFrom` 必须保留在 provenance。
6. API key 不进入 Claim、Provenance、日志或 JSONL。
7. 重复输入使用稳定 claimKey，不能产生重复 Claim。

## CLI 设计

```text
lintwiki extract --source <relative-path>
lintwiki extract --source <relative-path> --allow-remote --persist
lintwiki extract --source <relative-path> --allow-remote --persist --json
```

- `--allow-remote`：授权发送来源片段；
- `--persist`：将合法 Claim/Provenance 写入 SQLite；
- 无 `--persist`：只输出候选，不写 SQLite；
- 默认 provider 为 local-deterministic，不需授权。

## 验收标准

1. 未授权 fake fetch 调用次数为 0。
2. 授权后合法 Claim 写入 SQLite，含 sourcePath、startLine、endLine、provider、model。
3. provenance 含 inputHash、token、cost、fallbackFrom（如有）。
4. 非法 Evidence 不落库。
5. 同一输入重复 persist 不产生重复 Claim。
6. 远端 HTTP 失败后 local fallback 可持久化，且标记 fallbackFrom。
7. `sources/` 与 `wiki/` 文件字节完全不变。
8. `pnpm check` 全绿，S0–S7.9 不回归。

## 本阶段不做

- 不把远端 Claim 自动写入 Wiki。
- 不自动裁决冲突。
- 不做 Claim 独立裁决 UI。
- 不改变 local-deterministic 默认行为。

## 实际结果

- 新增 `claims/persist.ts`：合法 Claim 与 provenance 写入 SQLite。
- `extract --persist` 落库，`blockKey='claims'` 与页面 `entries` 区分存放。
- 未授权时仍零网络请求。
- 重复 persist 不会重复产生 Claim（稳定 claimKey）。
- 实测：来源与 Wiki 哈希前后完全一致，`wiki/` 目录仍为空。
- 验证：**130 模块 / 440 依赖，0 违规，43 文件 / 239 测试全绿**。

## 尚未完成

- 远端 Provider 的真实网络联调（fake fetch 已覆盖授权/回退/结构校验）。
- Claim 裁决 UI。
- 远端 Claim 参与页面生成的可选开关。
