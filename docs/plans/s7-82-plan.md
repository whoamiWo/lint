# S7.82：extract 来源路径边界

## 背景

CLI `extract --source` 直接 `resolve(cwd, config.sources, options.source)` 后读取。绝对路径或 `../` 可越出来源目录，私密文件会被抽取；配合远端授权可能发送给模型，配合 `--persist` 会把越界路径写为来源身份。

## 变更

- `apps/cli/src/commands/extract.ts`：读取前要求目标是 sources 目录内的文件，使用 `isRealPathWithin` 同时阻止词法穿越和符号链接逃逸。
- 非法输入返回退出码 2 和可操作提示，不读取、不输出内容、不持久化。
- `apps/cli/tests/extract.test.ts`：覆盖 `../private.md` 和绝对路径，含 `--persist`。

## 验证

- 修复前越界抽取退出码 0；修复后退出码 2，输出不含私密内容。
- extract 相关 3 文件 13 测试通过；typecheck、依赖边界、测试可达性、149 文件/671 测试、Web build、build-portable、verify-portable 全绿。
