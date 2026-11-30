# S7.16 计划：本地全文搜索

状态：已完成第一轮

## 目标

普通用户可以不记 pageKey，直接搜索中文或英文词找到页面。

## 技术选型

- SQLite FTS5（包内 runtime 已验证可用）。
- 不用 trigram：实测 2 字中文查询（"缓存"）无法命中。
- 用 **CJK 逐字空格 + unicode61**：
  - 索引时把 CJK 字符用空格分隔，ASCII 词保持原样；
  - 查询时同样转换，含 CJK 的查询变成短语匹配；
  - 2/3/4 字中文、ASCII 词、混合查询都验证命中。
- 摘要不用 FTS `snippet()`（会带空格），从 `raw` 列在 JS 中按原样截取。

## 设计

```text
apply 阶段 B（索引更新）
  → 把已写入页面放进 FTS 索引（增量）
doctor --recover
  → 全量重建 FTS
搜索
  → FTS MATCH 找页面 → raw 截取摘要 → 返回
```

- FTS 是派生索引，可随时从 Markdown 重建。
- 不存在的页面结果在返回前按 `pages` 索引过滤。

## 交付物

| 模块 | 内容 |
|---|---|
| `core/src/search/tokenize.ts` | CJK 空格化与 MATCH 查询构造 |
| `core/src/search/search.ts` | 摘要计算与结果拼装 |
| `storage/src/schema.ts` | v6：`page_fts` |
| `core/src/apply/apply-plan.ts` | 写入后索引页面 |
| `core/src/recovery/repair-index.ts` | 重建 FTS |
| `apps/server/src/routes.ts` | `GET /api/search?q=` |
| `apps/cli` | `lintwiki search <query>` |
| `apps/web` | 搜索框与结果列表 |

## 验收标准

1. 2 字中文（"缓存"）命中。
2. ASCII 词大小写不敏感命中。
3. 无结果返回空数组，不抛错。
4. 重新 apply 后旧内容不再命中。
5. 删除 SQLite 后 `doctor --recover` 重建，搜索恢复。
6. API 与 CLI 返回一致。
7. `pnpm check` 全绿，S0–S7.15 不回归。

## 本阶段不做

- 不做语义搜索 / 向量搜索。
- 不做来源文件（sources）搜索，仅搜索 Wiki 页面。
- 不做搜索结果里的高亮标签（先纯文本摘要）。

## 实际结果

- SQLite schema 升至 v6，新增 FTS5 `page_fts` 派生表。
- CJK 使用逐字空格 + 短语查询，实测 2 字中文「缓存」、3 字「十分钟」、英文 Redis/TTL 均命中。
- apply 阶段 B 增量同步页面全文索引；`doctor --recover` 全量重建。
- 新增 `GET /api/search?q=`，摘要从原始 Markdown 截取，不展示索引空格。
- 新增 `lintwiki search <query> [--json]`。
- Web 主面板新增搜索框，点击结果可打开页面。
- 修复真实 HTTP query 被 app.ts 剥离的测试盲点：server 显式传递 `URLSearchParams`。
- 实测绿色 CLI：中文搜索命中 cache，英文 REDIS JSON 搜索命中，未知词返回空。
- 验证：**154 模块 / 581 依赖，0 违规，56 文件 / 310 测试全绿**；Web build 通过。

## 设计边界

- 只搜索已编译 Wiki 页面，不搜索 sources；未映射/未 apply 页面不会进入索引。
- 不做语义搜索、向量搜索或高亮。
