# S7.20 计划：本地服务加固与版本单一来源

状态：已完成

## 背景：分析发现的真实问题

本轮对写入路径、服务端边界与 CLI 解析做了系统性核查，发现四处真实问题，不是功能堆砌：

### 1. `cmd /c start` 命令注入（open 路径）

`openExternally` 在 Windows 用 `cmd.exe /c start "" <路径>`。cmd 会对命令字符串做二次解析：Node 只在参数含空格时才自动加引号，因此 `a&calc.md`（无空格）会被原样拼接，`&` 被当成命令分隔符。实测：

```text
cmd.exe /c echo a&echoINJ      → 把 echoINJ 当独立命令执行
cmd.exe /c echo "a&echo INJ"   → 仅因为含空格被 Node 加了引号才幸免
```

`isValidPageKey` 允许 `&`、`|`、`%`，也就是说合法命名的页面/目录既打不开，也是注入入口。

### 2. `/health` 版本号漂移

`app.ts` 缺省版本硬编码 `'0.1.0'`，无人传入，所以 `/health` 报 0.1.0 而 `/api/status` 报 0.2.0——与 S7.18 修过的 `schema:3` 是同一类 bug。

### 3. POST 请求体无上限且坏 JSON 被静默吞掉

- `readBody` 无大小限制，恶意/异常请求可无限制消耗内存；
- `JSON.parse` 失败返回 `{}`，等于「坏请求悄悄变成空请求」，写操作可能被错误放行。

### 4. 取值标志缺值时静默回退

`apply --root`（忘记给值）会落到**当前目录**执行写入；`apply --plan` 缺值会静默应用最近一次计划；`serve --port abc` 会得到 `NaN` 端口。对写命令来说这是误伤用户文件的真实路径。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/server/src/open.ts` | Windows 改用 `explorer.exe`（CreateProcess 直连、不经 shell）；`openExternally` 可注入 exec，吞掉 explorer 的成功退出码 1；`resolveOpenTarget` 补反斜杠与控制字符校验 |
| `packages/core/src/version.ts` | 新增 `APP_VERSION` 唯一来源；CLI、`/health`、`/api/status` 共用 |
| `apps/server/src/app.ts` | 请求体 1 MiB 上限（413 `PAYLOAD_TOO_LARGE`）；坏 JSON 返回 400 明确错误；口令改为恒定时间比较 |
| `packages/core/src/errors/codes.ts` | 新增 `PAYLOAD_TOO_LARGE` 错误码（全部四个映射表） |
| `apps/cli/src/index.ts` | `findMissingFlagValue`：`--root/--port/--plan/--run/--source/--key/--note/--conflict/--winner/--web-root` 缺值即退出 2；`--port` 校验 1–65535 整数 |
| 测试 | `apps/server/tests/hardening.test.ts`（5 条）、`apps/server/tests/open.test.ts`（命令与退出码语义）、`apps/cli/tests/flags.test.ts`（9 条）、`errors.test.ts` 改为以 `ERROR_CODES` 为准防漂移 |

## 关键决策

- 选 `explorer.exe` 而非给 cmd 参数手动加引号：Windows 路径里 `%VAR%` 会被 cmd 展开（`%` 是合法文件字符），`^`/`!` 也有解析风险；不经 shell 才是正解。
- 口令比较长度不同时也执行一次 `timingSafeEqual`，避免用响应时间推断口令长度。
- 没有新增「未知标志」校验：当前接口改动面大、误报风险高，留给后续。

## 验收标准与结果

1. `/health` 的 version 等于 `APP_VERSION`，不再是 0.1.0 ✅
2. `openCommandFor` 在 win32 返回 `explorer.exe`，路径含 `&|%` 原样传递 ✅
3. 退出码 1 在 win32 视为成功，其他码与 linux/mac 仍失败 ✅
4. >1 MiB POST → 413；坏 JSON → 400 且明确提示 ✅
5. `apply --root`、`apply --plan`、`doctor --run`、`search … --root`、`serve --port abc` 全部退出 2 且不执行 ✅
6. `--root=<dir>` 与 `--root <dir>` 旧用法不受影响 ✅
7. `pnpm check`：160 模块 / 599 依赖 0 违规；60 文件 / 349 测试全绿 ✅
8. 绿色包重新打包与 `verify:portable` 全部通过 ✅

## 本阶段不做

- 不做「未知标志」全局校验；
- 不改 Web UI（无渲染层测试依赖）；
- 不扩大 `/api/open` 白名单。
