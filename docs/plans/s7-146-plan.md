# S7.146：静态资源扩展名大小写

## 背景

Windows 文件系统允许通过 `.JS` 请求 `.js`，但 MIME 映射用大小写敏感的 `extname`。`app.JS` 返回 `application/octet-stream`，配合 nosniff 无法作为 ES 模块加载。

## 变更

- `apps/server/src/static.ts`：MIME 查询前统一小写扩展名。
- `apps/server/tests/static.test.ts`：大写 `.JS` 返回 JavaScript MIME 和 nosniff。

## 验证

- 修复前及移除修复后：新增回归报 `expected 'application/octet-stream' to be 'text/javascript; charset=utf-8'`。
- 静态资源 9 测试通过；全量 158 文件、735 测试通过。
- `corepack pnpm typecheck`、Web 构建、便携包构建与干净环境验证通过。

## 不做项

- 不扩大静态文件白名单，不修改路径解析或缓存策略。
