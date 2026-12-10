# S7.174：给本地服务加安全响应头，并拒绝非本机 Host

## 背景

服务只监听 `127.0.0.1`（`apps/server/src/index.ts:25`），但「只绑本机」不等于「本机之外进不来」：

- **DNS rebinding**：攻击者页面里的 `fetch('http://evil.example:7420/api/...')`，
  把 `evil.example` 解析到 `127.0.0.1` 后就能打到本机服务，浏览器发出的 `Host`
  正是 `evil.example:7420`。当前 `apps/server/src/app.ts` 完全不看 `Host`，
  唯一拦住它的是 URL 里的一次性口令。
- **页面内容注入**：Wiki 页面渲染的是用户导入的 Markdown。`remark` 只读不改，
  但渲染出的 HTML 若含 `<img onerror=...>`，在没有 CSP 的情况下会拿到页面脚本上下文，
  再以同源身份调 `/api/adjudication` 之类写接口。
- **嵌入**：任何站点都能用 `<iframe>` 套住本机界面，做点击劫持。

现状是部分做了：`json()` 与静态分支各写了一份头，只有 `nosniff` 与 `no-referrer`，
没有 CSP、没有 `frame-ancestors`、没有 Host 校验。两份头各写一遍，漏改一处就静默失效。

## 变更

1. `apps/server/src/app.ts` 新增 `SECURITY_HEADERS` 常量，`json()` 与静态分支共用：
   - `x-content-type-options: nosniff`
   - `referrer-policy: no-referrer`（启动 URL 带口语，不能泄漏给外部）
   - `x-frame-options: DENY`（老浏览器兜底）
   - `content-security-policy`：`default-src 'self'; script-src 'self'; style-src 'self'
     'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self';
     object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
     - `style-src` 保留 `'unsafe-inline'`：React 会写行内 `style` 属性，去掉会让界面错版。
     - `script-src` 不放 `'unsafe-inline'`：Vite 产物是外部脚本，没有内联脚本的正当需求。
2. 新增 `isLocalHostHeader()`，只接受 `127.0.0.1`、`localhost`、`::1`（任意端口）。
   不匹配时 403，且**在鉴权之前**返回——rebinding 请求不该有机会试口令。
   缺失 `Host` 时放行：HTTP/1.0 与单元测试构造的请求都没有它，而浏览器一定会发，
   所以放行不会留下 rebinding 口子。

## 验证

- 新增 `apps/server/tests/security-headers-s7174.test.ts`：
  - `/health` 与静态壳都带 CSP、`nosniff`、`X-Frame-Options`
  - `Host: evil.example:port` → 403，且响应体不含任何工作区数据
  - `Host: localhost:port` → 正常
  - 未带 `Host`（直接调 handler 的老测试形态）→ 仍按原逻辑处理
- `corepack pnpm check`。

## 不做项

- 不加 CORS 头。同源之外本来就不该访问；默认无 `Access-Control-Allow-Origin`
  已经是最严的答案，加任何值都是放宽。
- 不改一次性口令的传递方式（仍在启动 URL 里）。改成 header 需要前端与 CLI 同时改，
  且会破坏「点开链接即用」的体验，权衡后留给发布前单独评估。
- 不引入 `helmet` 之类的依赖。四个头写成常量就够，多一个依赖进绿色包不划算。
