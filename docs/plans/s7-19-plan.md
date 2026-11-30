# S7.19 计划：Web API 客户端测试

状态：已完成

## 背景

Web 层约 1200 行 TypeScript，此前只有 HighlightText 的 9 个测试。
`api.ts` 是浏览器与本地服务的唯一通道：所有写操作（预览、应用、裁决）都经过它，
一旦路径、编码或请求头出错，界面会静默失败或把错误状态写到错误的接口。

本机没有 jsdom/testing-library（无外网），所以本阶段只覆盖**不需要 DOM 的纯逻辑层**：
`createApi` 的请求构造与错误归一化。

## 覆盖点

| 风险 | 测试 |
|---|---|
| 口令丢失导致 401 | 每个请求都带 `Authorization: Bearer` |
| 中文/特殊字符把查询串搞坏 | `search`、`page`、`apply` 的 key/id 都经 URL 编码 |
| 服务端错误被吞掉变成「操作失败」 | 错误响应转成 `ApiError`，保留 status/code/message |
| 服务端返回缺字段的错误体 | 兜底为 `HTTP_ERROR / 请求失败`，不出现 undefined |
| 无请求体的 POST 误报 content-type | 只在有 body 时设置 `application/json` |
| 应用变更缺少显式确认 | `apply` 请求体固定包含 `confirm: true` |

## 发现的问题

测试直接暴露了一处设计假设：`preview()` 是 POST 但没有请求体，
因此不应该设置 `content-type`（否则服务端对空 JSON 体的解析可能出错）。
现有实现本来就正确；测试把这层隐式契约显式化了。

未发现需要修改的功能缺陷。

## 实际结果

- 新增 `apps/web/tests/api.test.ts`：9 个用例，全部通过。
- 第一轮「POST 必带 content-type」的错误假设被测试失败当场纠正——证明测试有效。
- `pnpm check`：157 模块 / 587 依赖，0 违规；58 文件 / 331 测试全绿。
- Web build、绿色包打包与 `verify:portable` 全部通过。

## 本阶段不做

- 不安装 jsdom/@testing-library（无外网依赖，且收益主要用于渲染层，另行评估）；
- 不改 `api.ts` 实现（测试证明其已符合契约）；
- 不覆盖 React 组件渲染行为。
