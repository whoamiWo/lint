# S7.21 计划：路径防护统一与裁决锁崩溃恢复

状态：已完成

## 背景：继续核查发现的两个真实问题

### 1. `/api/pages/<key>` 路径穿越（已确认可利用）

页面详情接口用 `join(wikiDir, pageKey + '.md')` 拼路径，没有边界校验。
URL 编码的斜杠 `..%2F` 不会被 WHATWG URL 归一化（只有整段为 `%2E%2E` 才会被折叠），
解码后变成 `..`，一级越界即可读到 wiki 同级目录。

实测（用真实 handleApi 调用）：

```text
防护前：
  GET /api/pages/..%2Fsources%2Fsecret → 200，返回 sources 文件全文
  GET /api/pages/..%2F..%2F..%2Fsecret → 404（路径不存在，但仍越出了工作区）
防护后：
  两者均 404
```

同类隐患还分散在五处 `startsWith` 前缀判断里（open、static、workspace init、
recovery inspect、slice apply）。它们目前因上游已做 `..` 校验或 URL 归一化而恰好安全，
但模式本身脆弱：`C:\w\wiki` 会被 `C:\w\wiki-evil\a.md` 骗过，
Windows 大小写混写时也会误判。任何新增调用点都可能踩中。

### 2. 裁决写入锁崩溃后永久失败

`adjudications.jsonl.lock` 用独占创建实现互斥，但进程崩溃会留下锁文件：
之后每次裁决都等满 10 秒然后报「等待裁决写入锁超时」，只能手工删文件，
`docs/recovery.md` 也没有对应条目。这是可用性缺陷，与恢复手册的承诺不一致。

## 变更

| 文件 | 内容 |
|---|---|
| `packages/core/src/fs/path-guard.ts` | 新增 `isWithinPath`：两侧 resolve、段边界判断、Windows 大小写不敏感 |
| `apps/server/src/routes.ts` | `readPage` 先 resolve 再校验 `isWithinPath(wikiDir)`，越界即 404 |
| `apps/server/src/open.ts` `static.ts` `workspace.ts` `packages/core/src/recovery/inspect.ts` `packages/core/src/slice/apply.ts` | 五处 startsWith 前缀判断统一改为 `isWithinPath` |
| `packages/core/src/adjudication/append.ts` | 锁文件超过 30 秒视为崩溃残留自动接管；超时与阈值可注入 |
| `docs/recovery.md` | 新增 6.1「裁决一直报写入锁超时」的自愈说明 |
| `tools/release/verify-portable.mjs` | 直接对打包后的 server 发请求，验证穿越返回 404、无口令返回 401 |

## 验证要点

- 用真实 `handleApi` 调用证明漏洞存在：去掉防护后请求返回 200 并泄露 sources 内容，恢复防护后返回 404。
- 回归测试失败式验证：临时移除防护，「编码的 .. 不能带出 wiki 目录」用例失败，确认测试不是空转。
- 陈旧锁（5 分钟前 mtime）被接管并在 2 秒预算内完成写入；新鲜锁在 150ms 预算后仍拒绝且 JSONL 不被写入。
- `pnpm check`：162 模块 / 606 依赖 0 违规；61 文件 / 359 测试全绿。
- 绿色包重新打包，`verify:portable` 含穿越拒绝验证，全通过。

## 本阶段不做

- 不为 apply 增加跨请求互斥（并发写同一计划写出的字节相同，收益低、引入状态机复杂度高）；
- 不校验「未知标志」（改动面大，单独评估）。
