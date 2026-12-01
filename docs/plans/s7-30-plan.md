# S7.30 计划：静态资源目录请求打死服务进程

状态：已完成

## 背景

审计 `serveStatic` 发现严重的可用性缺陷：

- 任何**免 token** 的 GET（比如浏览器、甚至本地网页发起的 `fetch('http://127.0.0.1:PORT/assets/')`）
  请求到一个真实存在的**目录**路径；
- 旧代码 `existsSync(path)` 为真就直接 `readFile` → EISDIR 抛错；
- 静态分支在请求处理器的错误边界**之外**，这个异常成为未处理的 Promise rejection——
  在 Node 默认策略下直接让本地长驻进程崩溃；
- 服务挂了用户界面当然再也打不通。

Vitest 实测：发出 `GET /assets/` 后，请求挂起、测试进程标记 `Errors 1`、EISDIR 从 `app.ts` 逃逸出来。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/server/src/static.ts` | 用 `stat().isFile()` 判定目标；目录、不存在、设备一律 SPA 回退到 index.html；index.html 不存在返回 undefined；readFile 异常同样吞掉返回 undefined |
| `apps/server/src/app.ts` | 静态分支整体包进 try/catch：出错落到鉴权/404 路径，绝不向未带口令的请求暴露内部错误，也不留下未处理拒绝 |
| `apps/server/tests/static.test.ts`（新增） | 3 条：目录请求不打死进程且服务仍可用；正常资源免口令 + content-type 正确；编码穿越仍被拒且回前端壳 |

## 验证

- 移除修复→测试失败：`GET /assets/` 直接 EISDIR 逃逸、请求挂起；
- 修复后 `pnpm check`：169 模块 / 640 依赖 0 违规；67 文件 / 394 测试全绿；
- Web 构建 + 绿色包 + `verify:portable` 全通过。

## 本阶段不做

- 不改 SPA 回退语义（未知路径仍回 index.html，前端路由负责展示）；
- 不改免 token 范围（数据接口仍逐个校验）。
