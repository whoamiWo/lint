# S7.24 计划：多关键词高亮修复

状态：已完成

## 背景

搜索结果摘要由服务端围绕**首个**查询词截取（`makeSnippet` 取第一个 term），
而界面把**整个查询串**当成一个高亮词：

```tsx
<HighlightText text={hit.snippet} needles={[query]} />
```

于是搜索「redis 缓存」时，摘要里依次出现 `Redis` 与 `缓存`，
但界面上一个高亮都不会出现——高亮永远不生效，用户看不出命中在哪。

服务端搜索本身是 AND 语义（所有词都命中才算结果），所以「有结果但没有高亮」是很明显的体验缺口。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/web/src/components/SearchPanel.tsx` | 新增 `queryNeedles(query)`：按空白拆分查询词并过滤空串；高亮改用拆分后的词 |
| `apps/web/tests/highlight.test.ts` | 2 条：拆分规则、拆分后分别命中 |

## 验证

- `queryNeedles('redis 缓存')` → `['redis', '缓存']`；空查询 → `[]`
- 摘要 `使用 Redis 缓存十分钟` 用拆分后的词高亮 → 命中 `Redis` 与 `缓存` 两段
- 单元测试与 `pnpm check` 全绿：164 模块 / 622 依赖 0 违规；63 文件 / 371 测试
- Web 重新构建，绿色包打包与 `verify:portable` 全通过

## 本阶段不做

- 不改 `makeSnippet` 的截取策略（仍围绕首个词）；
- 不改服务端 `buildMatchQuery` 的 AND 语义。
