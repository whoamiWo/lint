# S7.12 计划：远端真实 HTTP 联调与密钥收口

状态：已完成第一轮

## 背景

S7.10 的远端验证全部基于 fake fetch。真实链路存在两处未验证的缺口：

1. `extract.ts` 从未读取 API key，远端请求不会携带 authorization 头；
2. 没有真实 HTTP 请求（连接、超时、响应解析、失败回退）被验证过。

## 目标

用**本机真实 HTTP 服务**（OpenAI 兼容 stub，真实 socket，无 fake fetch）验证完整远端路径：

```text
未授权 → 请求数必须为 0
授权 → 真实 HTTP POST → 结构校验 → normalize → persist
失败 → 回退本地，fallbackFrom 保留
坏证据 → 丢弃不落库
密钥 → 出现在请求头，绝不出现在输出/日志/JSONL
```

## 交付物

| 模块 | 内容 |
|---|---|
| `apps/cli/src/commands/extract.ts` | 从环境变量读取密钥；展示估算成本 |
| `packages/llm/tests/http-e2e.test.ts` | 真实 socket stub 验证 openai 路径 |
| `apps/cli/tests/extract-remote-e2e.test.ts` | 完整 CLI 链路：授权/失败回退/坏证据/密钥不泄漏 |

## 环境变量约定

| Provider | 环境变量 |
|---|---|
| openai | `OPENAI_API_KEY` |
| anthropic | `ANTHROPIC_API_KEY` |
| ollama | 不需要 |

- 密钥只从环境变量读取，不进 config.json；
- 缺失时提示如何设置，不静默空跑；
- 绝不写入输出、日志、SQLite、JSONL。

## 验收标准

1. 未传 `--allow-remote`：stub 服务器收到 0 个请求。
2. 授权后 stub 收到 1 个 POST，authorization 头正确。
3. 合法响应的 Claim 持久化，provenance 含真实 token 用量与成本。
4. 响应 HTTP 500 时回退本地，provenance 标记 `fallbackFrom: 'openai'`。
5. 证据行号越界或 quote 不存在的 Claim 被丢弃，不落库。
6. 输出与 JSONL 中不包含密钥字符串。
7. `pnpm check` 全绿，S0–S7.11 不回归。

## 本阶段不做

- 不验证公网 OpenAI/Anthropic（无凭据，违反零外网约束）。
- 不把远端结果自动写入 Wiki。

## 实际结果

- 修复缺口：`extract.ts` 现在从环境变量读取 `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`，之前远端请求不带授权头。
- 未授权提示会明确告知缺少哪个密钥变量。
- 远端结果会输出真实用量与估算成本。
- 新增真实 socket HTTP 测试：openai 请求头与用量、HTTP 500、非 JSON、结构不合规、回退、ollama 端点、local 零连接。
- 新增 CLI 真实链路测试：未授权零请求、授权后真实请求与落库、密钥不泄漏、失败回退、行号越界与 quote 不符均丢弃。
- 真实运行验证（本地 stub 服务器）：未授权 0 请求；授权后携带 `Bearer` 头；用量 210/55 tokens，成本 $0.0000315；accept → preview → apply 后页面出现“已接受”条目。
- 验证：**140 模块 / 496 依赖，0 违规，48 文件 / 265 测试全绿**。
