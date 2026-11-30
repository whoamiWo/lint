# S7.8 计划：工作区向导、外部打开与恢复可见性

状态：已完成第一轮

## 目标

把已实现的后端能力变成普通用户可触达的入口：

```text
启动 → 无配置则进入初始化向导 → 建目录与 config → 直接可用
                                          ↓
                              预览 / 应用 / 问题 / 裁决
                                          ↓
                              版本可见 + 恢复记录可见 + 可点恢复
```

## 交付物

| 模块 | 内容 |
|---|---|
| `apps/server/src/workspace.ts` | 未初始化状态、`needsInit`、可重载 |
| `apps/server/src/open.ts` | 白名单式外部打开 |
| `apps/server/src/routes.ts` | workspace / init / open / recovery API |
| `apps/web/src/components/SetupWizard.tsx` | 初始化向导 |
| `apps/web/src/components/RecoveryPanel.tsx` | 恢复记录与恢复操作 |

## 未初始化状态

- 服务始终可启动。
- 缺少 `.lintwiki/config.json` 时使用内存默认配置，`needsInit: true`，不写盘。
- 除 `status`、`workspace`、`init` 外，其他 API 返回 `CONFIG_INVALID`。
- 不创建任何目录，避免未经用户同意就写入文件。

## 初始化

API：`POST /api/workspace/init`

请求：`{ sources: string, wiki: string, pageMapping?: { strategy } }`

规则：

1. 只接受相对目录名：拒绝绝对路径、盘符、`..`、空白、保留名。
2. 目标必须位于工作区内。
3. 已存在 `config.json` 时拒绝覆盖（返回 409）。
4. 创建 `sources/`、`wiki/`、`.lintwiki/config.json`。
5. 成功后重载工作区，无需重启进程。

## 外部打开

API：`POST /api/open`

请求：`{ target: 'wiki' | 'sources' | 'page', pageKey?: string }`

规则：

- 服务端自行解析路径，不接受任意路径或命令字符串；
- 路径必须落在工作区内且存在；
- 未知 target 返回 400；
- 执行失败返回 `IO_ERROR`，不影响服务。

## 恢复可见性

- `GET /api/recovery`：列出所有 journal 与 inspect 结果（含文件状态、blockers）。
- `POST /api/recovery/:runId/recover`：
  - 仅 `recoverable` 可执行；
  - 复用 `repairIndex` + `runLintSuite`；
  - 成功后标记 `recovered`；
  - `failed_unsafe` 返回 409，且不修改文件。

## 验收标准

1. 无 config 启动时 `status.needsInit === true`，其他 API 返回 `CONFIG_INVALID`。
2. 初始化后可立即 preview/apply，无需重启进程。
3. 初始化拒绝绝对路径、`..`、盘符、已存在 config。
4. `/api/open` 拒绝工作区外路径与未知 target。
5. `/api/recovery` 返回 journal 列表与状态。
6. `recoverable` 可恢复；`failed_unsafe` 返回 409 且文件不变。
7. UI 未初始化时显示向导，初始化后自动进入主界面。
8. UI 显示 app/node/schema 版本与恢复记录。
9. `pnpm check` 与 Web build 全绿，S0–S7.7 不回归。

## 实际结果

- 无 config 工作区可以启动，`status.needsInit=true`。
- 未初始化时 preview 被拒绝，init API 可创建目录与 config，随后无需重启即可 preview。
- 初始化拒绝目录逃逸、绝对路径、重复 config。
- `/api/open` 使用 target 白名单，不接受任意命令/路径。
- `/api/recovery` 与 recover API 接入 repairIndex + runLintSuite。
- Web 新增 SetupWizard、RecoveryPanel、版本展示、打开 Wiki 目录按钮。
- 验证：**128 模块 / 427 依赖，0 违规，41 文件 / 232 测试全绿**；Web build 通过。

## 尚未完成

- `/api/open` 在 Windows 外的真实 GUI 打开尚未在各平台验证。
- 工作区向导仍使用目录名输入，未接入原生文件夹选择器。
- recovery 页面尚未展示全部文件 hash 对比细节。
