# ADR-003：SQLite 驱动首选 `node:sqlite`，全部访问经 DatabasePort

- 状态：已接受（附带回退方案）

## 决策

1. 首选 Node 内置 `node:sqlite` 的 `DatabaseSync`。
2. 所有数据库访问必须经过 `@lintwiki/core` 导出的 `DatabasePort`（定义于 `packages/core/src/ports/store.ts`），仓储层不得直接 import 任何驱动。
3. 当前 `packages/storage/src/db/` 只实现 `node-sqlite.ts`，不存在 `better-sqlite3.ts` 或驱动配置切换；原生驱动仅作为需要重新实现时的回退方案。
4. 当前发布使用随包携带的 Node 22.19+ 运行时，直接加载 `node:sqlite`；启动入口不再注入 `--experimental-sqlite`。

## 理由

1. **打包是产品纲领**：`better-sqlite3` 是原生模块，单文件分发需要处理 `.node` 资产释放、平台 ABI 匹配、Windows 上 pnpm 的 build script 白名单。任一环节出错都会破坏"双击即用"。
2. `node:sqlite` 无原生依赖，随运行时走，单文件打包风险最低。
3. 本项目 SQL 使用面很窄：建表、迁移、简单 CRUD、少量 JOIN。不需要 better-sqlite3 的高级特性。
4. `DatabasePort` 隔离了驱动访问，保留回退到原生驱动的可能，避免业务代码被单一选择锁死。

## 已知代价

- `node:sqlite` 的工具覆盖仍有限（如 online backup），且 API 依赖 Node 版本。
- **不能依赖用户系统的 Node 版本**——这一点与 ADR-005 自带运行时天然契合。
- 部分场景（WAL 细粒度控制、自定义函数）能力更弱；若 S1–S3 遇到阻塞，按回退方案切换到 `better-sqlite3`。

## 回退触发条件

出现以下任一情况即重新实现原生驱动回退并切换默认实现，同时更新打包方案（每平台分发包携带对应 `.node`）：

1. 无法建立所需索引或支持必需的事务隔离。
2. 迁移脚本无法在一个事务内完成。
3. 打包后无法定位数据库文件或有文件锁问题。

## 其他

- pnpm 10 默认不执行依赖的 build script，`package.json` 需声明 `pnpm.onlyBuiltDependencies: ["esbuild"]`（build 工具需要）；若启用 `better-sqlite3` 则追加该项。
- 数据库文件路径固定为 `<workspace>/.lintwiki/index.sqlite`，便于用户整体备份与删除重建。
