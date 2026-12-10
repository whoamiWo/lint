# S7.17 计划：搜索高亮与来源跳转

状态：已完成第一轮

## 目标

让用户从搜索结果继续完成两个动作：

```text
搜索关键词
  → 摘要中高亮关键词
  → 点击页面打开详情
  → 点击 Claim 来源
  → 直接打开 sources 文件所在目录
```

## 设计边界

- 高亮只在 Web 展示层做，不修改 Markdown；
- 搜索 API 与 CLI 的纯文本结果保持兼容；
- `/api/open` 继续只接受白名单 target，不接受任意路径；
- 来源跳转只打开 sources 目录（跨平台稳定），不伪装成支持编辑器行号定位；
- 查询词必须按文本处理，React 渲染不使用 `dangerouslySetInnerHTML`，避免 XSS。

## 交付物

| 模块 | 内容 |
|---|---|
| `apps/web/src/components/HighlightText.tsx` | 安全文本分段高亮 |
| `apps/web/src/components/SearchPanel.tsx` | 摘要命中词高亮、结果关键词状态 |
| `apps/web/src/components/PageDetail.tsx` | Claim 来源打开按钮 |
| `apps/web/src/api.ts` | `openSources` API helper |
| 测试 | 大小写、特殊字符、无命中、中文、XSS 文本安全 |

## 验收标准

1. 搜索摘要中的中文/英文命中词高亮。
2. 大小写查询仍能高亮实际文本。
3. 查询包含正则字符时不抛错、不注入 HTML。
4. Claim 来源按钮调用白名单 `target: 'sources'`，不发送任意路径。
5. Markdown 与 API 原始文本不变。
6. Web build 与 `pnpm check` 全绿。

## 本阶段不做

- 不做编辑器行列级跳转。
- 不改 `/api/open` 的安全白名单。
- 不把高亮标记写入搜索摘要或 Markdown。

## 实际结果

- 新增安全的 `HighlightText`：通过 React 文本节点分段，不使用 `dangerouslySetInnerHTML`。
- 中文、英文大小写、重复命中、重叠命中、正则元字符和 HTML 特殊字符均有测试。
- SearchPanel 摘要现在高亮当前查询词。
- PageDetail 增加「打开来源目录」与「在来源目录中查看」，只调用白名单 `target: 'sources'`。
- 真实 Windows API 验证：`/api/search?q=缓存` 与 `/api/search?q=redis` 均命中；`/api/open sources` 返回真实 sources 路径；路径穿越被拒绝。
- 修复真实 HTTP query 参数被 pathname 剥离的 bug，并增加真实 server 回归测试。
- 验证：**156 模块 / 583 依赖，0 违规，167 文件 / 793 测试全绿**；Web build 与绿色包自检通过。
- 修正慢测试：`issue-adjudication-order.test.ts` 原本写一个新鲜锁后白等 10 秒超时（实测 30 秒）。
  改为模拟崩溃残留 5 分钟的锁，走真实的陈旧锁接管路径，耗时降到 162ms，
  并且验证的是产品实际能力（崩溃后能继续裁决）而不是"必然超时"。

## 重要过程记录

本轮一度用 `write` 整体覆盖了 `packages/core/src/adjudication/append.ts`，
丢掉了已有的 token 身份锁、`reclaimStaleLock` 原子接管、同 ID 幂等、末尾换行自愈等能力。
被 `adjudication-lock.test.ts`、`jsonl-lock-aba.test.ts` 等既有测试立即拦住，
已用 `git checkout` 恢复。教训：修改既有模块前必须先读现有实现与测试，
不能假设它只是我上一轮写的样子。

## 测试基线修正

此前多轮报告中出现的「57 文件 / 321 测试」是 `grep` 截断读到的不完整摘要行。
真实基线一直是 **167 文件 / 793 测试**。后续报告以 `vitest run` 末尾汇总为准。
