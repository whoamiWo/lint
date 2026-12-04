# S7.78：工作区根目录配置边界

## 背景

配置 schema 只验证 `sources/wiki` 非空，`openWorkspace` 和 `reloadWorkspace` 直接将其解析成目录。`../outside` 会让扫描读取工作区外文件；`wiki/..` 会把整个工作区根作为 Wiki，页面 realpath 校验也继承这个错误边界。工作区内 junction 也能把根目录指向外部。

## 变更

- `apps/server/src/workspace.ts`：启动和 reload 共用 `dirsOf` 边界检查，目录必须是工作区的严格子目录，不接受工作区根本身。
- 已存在或沿不存在祖先可解析的目录必须满足 realpath 仍在根内，拒绝 junction/symlink 逃逸。
- 非法配置统一为可读的 `CONFIG_INVALID`；reload 在校验全部成功后才替换内存配置和目录。
- `apps/server/tests/workspace-path-s778.test.ts`：覆盖 `../`、绝对路径、`wiki/..`、junction 和 reload 失败无部分更新。

## 验证

- 修复前 3 个回归测试均失败，工作区可成功打开并继承外部目录；修复后 8 项工作区相关测试通过。
- 工作区相关测试 8/8 通过；typecheck、依赖边界、测试可达性、147 文件/665 测试、Web build、build-portable、verify-portable 全绿。
