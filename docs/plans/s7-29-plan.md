# S7.29 计划：带 BOM 的 Markdown 丢失 frontmatter

状态：已完成

## 背景

`parseFrontmatter` 里 BOM 剥离写在 `startsWith('---')` 判断**之后**：

```ts
const empty = { data: {}, body: raw, ... };
if (!raw.startsWith('---')) return empty;          // BOM 文件在这里就被判成"无 frontmatter"
const frontmatterInput = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;  // 这行根本走不到
```

Windows 上很常见：记事本、部分编辑器、从网页/微信保存的文件都带 UTF-8 BOM。
这类文件的效果是：

- `frontmatter` 策略下 `wiki_page` 读不到 → 全部来源 `unmapped` → 一个页面都不生成，界面上只有「跳过」；
- `title` 丢失，页面用文件名兜底；
- 用户完全没有线索：文件看起来是对的，只是保存时多了三个不可见字节。

## 变更

| 文件 | 内容 |
|---|---|
| `packages/core/src/markdown/frontmatter.ts` | 先剥 BOM 再做 `startsWith('---')` 判断与分行 |
| `packages/core/tests/frontmatter.test.ts` | 2 条：BOM 文件正常解析元数据；BOM 且未闭合时仍不误当元数据 |

注意 `body` 与行号语义未变：正文仍是原文切片，`bodyStartLine` 仍按剥离 BOM 后的行计算。

## 验证

- 移除修复→测试失败：`result.data.wiki_page` 为 `undefined`。
- 修复后 `pnpm check`：168 模块 / 636 依赖 0 违规；66 文件 / 391 测试全绿。
- Web 构建 + 绿色包 + `verify:portable` 全通过。

## 本轮顺带审计（无缺陷）

- `search/tokenize.ts`：白名单过滤 FTS 语法字符、CJK 逐字分隔 + 短语匹配，2 字查询可命中；
- `search/search.ts`：摘要围绕首个词截取，`toHits` 不依赖 FTS `snippet()`，中文不出现多余空格；
- `commands/doctor.ts`：默认只读，`--recover/--mark-completed` 必须带 `--run`，
  非 `recoverable` 时明确「未修改任何文件」并退出 2；
- `commands/preview.ts`：`loadConfigFromWorkspace` 对缺文件给出可读提示，不吞异常。
