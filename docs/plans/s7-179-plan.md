# S7.179：配置出错时告诉用户「改哪个文件」

## 背景

双击 `LintWiki.cmd` 启动，配置写坏时会看到：

```text
配置有误，无法继续。（配置项 providers.model 不合法：使用 openai 时必须指定 model，避免运行到一半才失败。）
```

然后窗口停在 `pause` 上。用户知道"配置有误"，但不知道配置文件在哪 ——
他刚双击的是一个目录里的 `.cmd`，脑子里没有 `LintWiki-Workspace\.lintwiki\config.json` 这个路径。

两个具体问题：

1. **双击路径的信息比 CLI 少。** `apps/cli/src/index.ts:113-118` 的 serve 分支只打印
   `error.message`，不走 `reportError`，所以连「提示：请打开配置文件，按提示修正后重试。」
   都没有。普通用户走的是双击，拿到的却是最差的那份提示。
2. **提示本身不含路径。** `ERROR_HINTS.CONFIG_INVALID` 是静态文案表，写不进动态路径。
   S7.173 修好了"字段错 vs JSON 错"，但两类错误都还停在"请打开配置文件"这一句 ——
   用户得先自己猜出文件在哪。

## 变更

1. `apps/cli/src/index.ts` 抽出模块级 `formatError(error): string`：
   - 非 `LintWikiError`：只输出 message（保持原样，不假装知道更多）
   - `LintWikiError`：message + `提示：${ERROR_HINTS[code]}` 两行
   - 若 `details.configPath` 是非空字符串，追加第三行 `配置文件：<绝对路径>`
2. `reportError` 改为调用它；serve 分支的 catch 也改为 `return reportError(error)`，
   两条路径从此输出一致。
3. 不把路径拼进 `ERROR_HINTS`：那是按错误码索引的静态表，塞动态内容进去，
   下一处复用它的人会拿到别人工作区的路径。

## 验证

新增 `apps/cli/tests/config-message-s7179.test.ts`，用 `run(argv, io)` 端到端断言：

- `preview --root <坏配置工作区>`：退出码 2；stderr 含 `提示：请打开配置文件`；
  含 `配置文件：` 且含真实 `config.json` 绝对路径；不含 `undefined`
- `serve --root <坏配置工作区> --no-open`：退出码 2，且**同样**含提示行与路径行
  （这条正是"双击路径信息更少"的回归锁；配置在监听之前就失败，不会挂住）
- 合法配置下不出现 `配置文件：` 行（避免无谓噪声）

反向验证：临时去掉追加路径的三行，两个用例必须变红。

## 不做项

- 不在错误里自动打开编辑器或资源管理器。那会在无 GUI 环境里失败，
  而且用户可能正想自己看完整报错。
- 不把路径写进 `/api/*` 的错误响应体。HTTP 那一侧的错误已经统一不带绝对路径，
  服务端日志与本地终端是两种场景，不合并。
- 不改 `ERROR_HINTS` 的措辞。"请打开配置文件，按提示修正后重试"本身是对的，
  缺的只是文件位置。
