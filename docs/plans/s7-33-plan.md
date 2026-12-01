# S7.33 计划：发布前完整旅程审计（4 个阻断级缺陷）

状态：已完成

## 背景

按「新用户真实旅程」用绿色包做端到端冒烟：`serve → init → preview → apply → 二次 apply → 搜索 → issues → claims`。
过程中发现 4 个阻断级缺陷，全部实测复现。

### 缺陷 1（阻断）：双区块同时更新时页面被静默写坏

`buildPlan` 增量拼接用**原始 pageText 的偏移量**逐块切片：

```ts
let candidate = pageText;
for (const block of blocks) {
  candidate = candidate.slice(0, span.contentStart) + nextContent + candidate.slice(span.contentEnd);
}
```

第一个块（summary）长度一变，第二个块（entries）的 `span` 偏移就失效。实测结果：

```
<!-- wiki:auto:start key=entries -->
-- 每晚两点重启服务。（来源：`deploy.md:4`）     ← 少了首字符 '-'
- 详见 不存在页面。（来源：`deploy.md:5`）
!-- wiki:auto:end key=entries -->                  ← 少了 '<'
```

页面被静默写坏，随后 `parseBlocks` 报 `UNCLOSED`，页面进入「标记损坏」状态无法再更新。

### 缺陷 2（高）：每次 apply 抹掉既有结论的可信度

阶段 B 先跑 `repairIndex`，它把所有页面的 entries claims 用 `provider: 'recovered-index'`、
`confidence: null` 重写。于是**未被修改**的页面也会冒出 `CLAIM_LOW_EVIDENCE`：

```
CLAIM_LOW_EVIDENCE | cache | 4 | 这条结论的证据较少，可信度有限。 | <key>:unknown
```

本地确定性生成的条目置信度本是 1，用户看到一堆「证据不足」误报。

### 缺陷 3（中）：`CLAIM_LOW_EVIDENCE` 的判定范围过宽

规则文档说「置信度缺失或偏低的**候选**」，实现却对页面所有 claims 判定。
远端 provider 生成时 entries 的 confidence 本就是 null，会整页报「证据不足」。

### 缺陷 4（阻断）：来源里的链接在页面中变成死文本

`stripInlineMarkdown` 把 `[[手册]]` 剥成 `手册`、`[文字](url)` 剥成 `文字`。
后果：Wiki 页面丢失互链（用户点不了），且 `LINK_BROKEN` 规则对来源里的链接**完全失效**。

## 变更

| 文件 | 内容 |
|---|---|
| `packages/core/src/plan/build-plan.ts` | 改为单遍拼接：偏移量全部取自原始 pageText，按 `contentStart` 升序输出 |
| `packages/core/src/recovery/repair-index.ts` | 重建时按 claimKey 复用既有 `provider`/`confidence`/`createdAt`/`sourceHash` |
| `packages/core/src/lint/run-suite.ts` | `lowEvidenceDrafts` 只针对 `blockKey === 'claims'` 的候选 |
| `packages/core/src/markdown/inline.ts` | `stripInlineMarkdown` 只去强调与行内代码，**保留链接结构** |
| `packages/core/tests/multi-block-update.test.ts`（新增） | 2 条：双区块同时变长/反向覆盖，断言页面标记完整、条目逐字正确 |
| `packages/core/tests/claims-provenance.test.ts`（新增） | 3 条：二次 apply 不产误报、repairIndex 保留可信度、候选仍报证据不足 |
| `packages/core/tests/synthesis.test.ts` | 3 条：wiki 链接保留、别名与 Markdown 链接保留、页面可被断链规则检查 |

## 验证

- 失败测试先行，全部实测失败（2 + 3 + 3 条）；
- 回滚验证：分别 `git checkout` 回退 `build-plan.ts`、`repair-index.ts`+`run-suite.ts`、`inline.ts`，
  对应测试重新失败，恢复后全绿；
- 验证链：typecheck → `pnpm check`（174 模块 / 665 依赖 0 违规；70 文件 / 415 测试全绿）
  → web build → build-portable → verify:portable；
- 绿色包端到端复验：

```
1.首次 apply: writtenFiles [cache.md, deploy.md]
2.二次 apply: issues created 2
3.页面 entries:
   - 每晚两点重启服务。（来源：`deploy.md:4`）
   - 详见 [[不存在页面]] 与 [[缓存决策]]。（来源：`deploy.md:5`）
   (标记完整成对)
4.issues:
   - LINK_BROKEN @deploy:9 不存在页面
   - LINK_BROKEN @deploy:9 缓存决策
```

## 本阶段不做

- 不改 `claimKey` 计算方式；
- 不为 `[[标题]]` 做模糊匹配（Obsidian 语义是匹配文件名，`[[缓存决策]]` 指向 `缓存决策.md`，当前报断链符合预期）；
- 不把 `recovered-index` provenance 抹平（只补不回退：缺记录时才建）。
