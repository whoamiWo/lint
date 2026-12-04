# S7.73：静态资源真实路径边界

## 背景

静态资源免口令且只检查词法路径；Web 目录内指向外部的文件符号链接或目录 junction 会暴露任意本机文件。

## 变更

- `apps/server/src/static.ts`：在读取普通文件或 SPA 回退页前使用 `isRealPathWithin` 校验真实路径。
- `apps/server/tests/static.test.ts`：真实 HTTP 无口令请求覆盖文件链接与目录链接，均须 404 且不含秘密内容。

## 验证

- 移除修复、保留文件链接测试时返回 200；恢复后返回 404。
- 静态测试 8/8 通过；typecheck、依赖边界、测试可达性、145 文件/656 测试、Web build、build-portable、verify-portable 全绿。
