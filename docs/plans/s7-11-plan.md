# S7.11 计划：Claim 裁决闭环

状态：已完成第一轮

## 目标

把候选 Claim 与页面 entries 接起来，让"摄取时合成"形成完整闭环。

```text
extract --persist → claims 候选（SQLite）
                        ↓ 裁决
              adjudications.jsonl（真源，带 payload）
                        ↓ apply 合并渲染
                 页面 entries 区块
```

## 为什么用 JSONL 承载 accepted 内容

`entries` 每次 apply 都由本地渲染重新生成。如果只把"接受"记在 SQLite，删除索引后已接受内容会丢失，违反"可重建"原则。

因此：

- 裁决事件携带 `payload`：文本、来源路径、起止行、provider、model；
- JSONL 成为 accepted 内容的真源；
- SQLite 只是索引；
- apply 从 JSONL 折叠出 accepted 集合，与本地条目合并渲染，并按 `sourcePath:startLine:text` 去重。

## 渲染规则

```md
<!-- wiki:auto:start key=entries -->
- 本地生成条目。（来源：`a.md:4`）
- 远端候选条目。（来源：`remote.md:12` · 已接受）
<!-- wiki:auto:end key=entries -->
```

- 本地条目在前，accepted 条目在后；
- accepted 条目追加 `· 已接受` 标记，与自动生成区分；
- rejected 或未裁决的候选不出现；
- 重复 accept 不产生重复行。

## 交付物

| 模块 | 内容 |
|---|---|
| `core/src/adjudication/types.ts` | 事件增加 `payload` |
| `core/src/adjudication/claims.ts` | 折叠 accepted/rejected claim 集合 |
| `core/src/plan/build-plan.ts` | entries 合并 accepted claim |
| `apps/cli/src/commands/claims.ts` | `claims list / accept / reject` |
| 测试 | 接受进页面、驳回不进、删库恢复、幂等 |

## CLI

```bash
lintwiki claims list --root <ws>
lintwiki claims accept --key <claimKey> --root <ws>
lintwiki claims reject --key <claimKey> --root <ws> --note "证据不足"
```

## 验收标准

1. `claims list` 列出候选及当前裁决状态。
2. accept 后 apply，条目出现在页面 entries 区块。
3. reject 后条目永不出现。
4. 删除 `index.sqlite` 后已接受内容仍出现（JSONL 真源）。
5. 重复 accept 不产生重复条目。
6. plan diff 正确反映新增条目。
7. 除 Wiki 页面外不改用户文件。
8. `pnpm check` 全绿，S0–S7.10 不回归。

## 实际结果

- 裁决事件增加 `payload`，accepted Claim 内容自包含在 JSONL 真源中。
- apply 读取 accepted Claim，与本地 entries 合并渲染并去重。
- reject Claim 不进入页面；重复 accept 不重复渲染。
- 删除 SQLite 后 accepted 内容仍可从 JSONL 恢复。
- 新增 `claims list/accept/reject` CLI。
- 新增 `GET /api/claims` 与 `POST /api/claims/adjudicate`。
- Web 新增候选结论面板，可直接接受或驳回。
- 新增 Claim 裁决集成测试。
- 修复：来源未变但新增 accepted Claim 时不再被跳过（新增回归测试）。
- 新增 v3 → v4 索引升级迁移测试。
- 验证：**137 模块 / 482 依赖，0 违规，46 文件 / 252 测试全绿**；Web build 与绿色包 E2E 通过。

## 本阶段不做

- 不做 Claim 冲突的自动裁决。
- 不做远端真实网络联调。
- 不做独立 Claim 页面；当前已集成到主面板。
