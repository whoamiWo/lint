# S7.88：链接协议与路径语义

## 背景

只有 HTTP(S) 被识别为外链，`mailto:`、`tel:`、`ftp:` 被误报断链。链接解析又无条件尝试根路径和全库同名匹配，使 `[x](b)` 可以错误命中 `docs/b`，`docs/a` 中 `[x](/b)` 也能命中 `docs/b`。

## 变更

- `packages/core/src/markdown/links.ts`：Markdown 链接按完整 URI scheme 识别外链；保留 Windows 盘符内链的既有忽略行为。
- `ExtractedLink` 记录 Markdown 根相对属性。
- `packages/core/src/lint/engine.ts`：wiki 短链接允许全库同名匹配，`.` 开头 wiki 路径按父级目录归一；普通 Markdown 链接只按所在目录解析；根相对链接只按 Wiki 根解析。
- 增加外链协议、普通相对路径和根相对路径回归测试。

## 验证

- 修复前三种 URI 均为 link，两个相对路径断链均被漏报；修复后外链不参与断链检查，两个断链均报告。
- 149 个测试文件、679 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
