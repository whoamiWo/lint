# S7.28 计划：打开系统窗口失败的可诊断化 + 回退

状态：已完成

## 背景

用户报告：点「打开 Wiki 目录」，界面提示「读写文件时出错。」。

排查结论：

- 正常环境实测 `/api/open` 成功（`{"ok":true,"path":...}`），路径解析与安全边界都正确；
- 失败发生在 `openExternally` 调用 `explorer.exe` 这一步。受限环境（PATH 不含 `C:\Windows`、
  安全软件策略拦截、系统组件缺失）会让 `spawn` 直接失败；
- 此时 `routes.ts` 把它统一包成 `IO_ERROR`：界面只显示「读写文件时出错。」+
  「检查目录是否存在/被占用」——**完全指错方向**，用户按提示去检查目录永远修不好；
- 上层丢弃了 `error.details.path`，界面也不展示，用户没有任何可自行操作的出口。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/server/src/open.ts` | Windows 上 `explorer.exe` 非「退出码 1」的失败回退到 `powershell.exe -Command Invoke-Item -LiteralPath <路径>`；两者都失败则抛原错误；新增 `openFailed()` 出口 |
| `apps/server/src/routes.ts` | 打开失败改用 `openFailed(error, path)`（`OPEN_FAILED` + `details.path`），不再冒充 `IO_ERROR` |
| `packages/core/src/errors/codes.ts` | 新增 `OPEN_FAILED`（500 / exit 2），提示「请手动打开下方路径；若每次都无法打开，可能是系统限制或安全软件拦截」 |
| `apps/web/src/api.ts` | `ApiError` 保留服务端 `hint` 与 `details` |
| `apps/web/src/App.tsx` | 错误条显示 `hint`；`details.path` 以等宽字体单列一行，可直接复制 |
| `apps/server/tests/open.test.ts` | 5 条：回退到 PowerShell、退出码 1 不回退、双失败保留原错误、非 Windows 不回退、`openFailed` 错误码与路径 |
| `apps/web/tests/api.test.ts` | 2 条：保留 hint/details；缺字段时为 undefined |

回退仍然**不经过 cmd.exe**：路径作为独立参数传给 PowerShell，不参与命令字符串拼接，命令注入面不变。

## 验证

- 移除修复→测试失败：`explorer` 抛 ENOENT 时整个 `openExternally` 直接 reject；`openFailed` 不存在；
  `ApiError.hint` 为 undefined。
- `pnpm check`：168 模块 / 636 依赖 0 违规；66 文件 / 389 测试全绿。
- 绿色包冒烟：
  - 正常环境 `POST /api/open {"target":"wiki"}` → `{"ok":true,"path":"..."}`
  - 受限 PATH（模拟 `explorer.exe` 无法启动）→
    `{"code":"OPEN_FAILED","message":"无法打开系统窗口。","hint":"请手动在文件资源管理器中打开下方路径…","details":{"path":"…\\wiki"}}`

## 本阶段不做

- 不自动创建「打不开时复制路径」的剪贴板操作（需要额外系统调用，超出当前必要范围）；
- 不改动 `resolveOpenTarget` 的白名单与路径边界（已正确）。
