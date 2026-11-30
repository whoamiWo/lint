# S4 计划：LLM Provider 抽象、结构化主张与冲突候选

状态：已完成（仅 S4）

## 目标

建立可切换、可测试、可追溯的 LLM 适配层。模型只在用户授权后的摄取合成阶段产出候选 Claim；不接入页面写入，不自动裁决，不改变现有 local-deterministic 主路径。

## 工作流

```text
Provider 配置
  → ClaimExtractor 统一接口
  → Provider 返回结构化候选
  → Zod schema 校验
  → Evidence 路径/行号/引用校验
  → Claim 归一化
  → 冲突候选检测
  → L2 CLAIM_CONFLICT / CLAIM_LOW_EVIDENCE
```

## 交付物

| 模块 | 职责 |
|---|---|
| `core/src/ports/llm.ts` | Provider 与 ClaimExtractor 端口，只含纯类型和接口 |
| `core/src/claims/types.ts` | Claim、Evidence、Conflict、Provenance 类型 |
| `core/src/claims/schema.ts` | LLM 结构化输出的 Zod schema |
| `core/src/claims/normalize.ts` | 候选清洗、证据定位和丢弃原因 |
| `core/src/claims/conflict.ts` | 同主题互斥 Claim 的确定性候选检测 |
| `core/src/provenance/types.ts` | provider/model/prompt/input/token/cost 元数据 |
| `packages/llm/src/local-deterministic.ts` | 无网络、无密钥的默认实现 |
| `packages/llm/src/openai.ts` | OpenAI 兼容 HTTP 适配器 |
| `packages/llm/src/anthropic.ts` | Anthropic HTTP 适配器 |
| `packages/llm/src/ollama.ts` | Ollama 本地 HTTP 适配器 |
| `packages/llm/src/factory.ts` | 按配置创建 Provider |
| `packages/llm/src/http.ts` | 超时、非 2xx、响应大小和 JSON 错误统一处理 |

## 关键约束

1. core 只依赖 `ClaimExtractor` 端口，不能 import Provider SDK 或 HTTP 客户端。
2. 适配器只返回结构化候选，不得写 Markdown、SQLite 或 LintIssue。
3. Evidence 必须包含 sourcePath、startLine、endLine、quote；路径必须是相对路径，行号必须为正且不超过源文件总行数。
4. quote 必须能在对应源文件中定位；允许空白差异，但不允许完全找不到。
5. Provider 请求通过注入的 `fetch` 发送，测试不访问网络。
6. API key 只从运行时配置读取，不写日志、不写数据库、不进入 provenance。
7. 缓存键由 provider、model、promptVersion、inputHash、sourceHash 组成；缓存命中不发请求。
8. 远端 Provider 失败时，调用方可以回退到 local-deterministic，但必须在 provenance/结果中标记 fallback，不得静默伪装成功。

## Provider 响应映射

| Provider | 请求形式 | 响应提取 |
|---|---|---|
| OpenAI | Chat Completions 兼容 JSON | `choices[0].message.content`，解析结构化 JSON |
| Anthropic | Messages API JSON | `content[].text` 合并后解析结构化 JSON |
| Ollama | `/api/chat` JSON | `message.content` 解析结构化 JSON |
| local-deterministic | 进程内规则 | 复用现有确定性条目，不产生网络请求 |

## L2 规则

| 规则 | 严重度 | 默认行为 |
|---|---|---|
| `CLAIM_CONFLICT` | warning | 生成待裁决候选，不阻断、不覆盖 |
| `CLAIM_LOW_EVIDENCE` | info | 丢弃或单独展示候选，不进入页面 |

## 验收标准

1. 四种 Provider 都实现统一接口，并通过契约测试。
2. fake fetch 覆盖成功、超时、非 2xx、非法 JSON、结构校验失败。
3. 无 Evidence、行号越界、引用无法定位的 Claim 不进入候选。
4. 同一缓存键第二次调用不发 HTTP 请求。
5. 同主题互斥 Claim 生成 `CLAIM_CONFLICT` 候选，不自动选择任何一方。
6. local-deterministic 无 HTTP、无 API key 也能工作。
7. provenance 不包含 secret，包含 provider/model/promptVersion/inputHash/token/cost 字段。
8. S0–S3 现有测试不回归；typecheck、dependency-cruiser、test 全部通过。

## 本阶段不做

- 不把 LLM Claim 写入 Wiki 页面。
- 不自动接受、驳回或合并冲突。
- 不实现 Claim/Evidence SQLite 迁移。
- 不在读取 API 或 UI 页面浏览时调用模型。
- 不访问真实 OpenAI、Anthropic 或 Ollama 服务。

---

## 实际执行记录（S4 完成）

### 真实命令与结果

| 命令 | 结果 |
|---|---|
| `corepack pnpm install` | 新增 `@lintwiki/llm` workspace 包及 unified 相关依赖 |
| `corepack pnpm typecheck` | 通过 |
| `corepack pnpm depcruise` | 87 模块 / 245 依赖，0 违规 |
| `corepack pnpm test` | **25 文件 / 157 测试全绿** |
| `corepack pnpm check` | 通过 |
| `lintwiki extract --source cache.md` | 只读抽取成功，无网络请求，无 Wiki 写入 |

### 已实现

- OpenAI Chat Completions、Anthropic Messages、Ollama `/api/chat` 适配器。
- 统一超时、非 2xx、非法 JSON、响应大小限制。
- `RawClaim` / `Evidence` Zod 结构校验。
- 路径逃逸、行号越界、引用找不到、无证据候选的丢弃与原因统计。
- `claimKey` 与冲突 `conflictKey` 的稳定哈希。
- `InMemoryExtractionCache`：provider/model/prompt/source hash 变化会失效。
- `withFallback`：远端失败时回退本地，并在 provenance 写入 `fallbackFrom`。
- L0/L2 规则分层：L2 的 `CLAIM_CONFLICT` 与 `CLAIM_LOW_EVIDENCE` 不阻断 apply。
- CLI `extract --source <path> [--json]`：只读查看候选、证据、丢弃项与冲突。

### 架构边界调整

最初的依赖规则只允许 `packages/llm` 依赖 `core/ports`，但远端适配器还必须使用 Claim schema，本地 Provider 需要复用纯确定性抽取函数。最终边界调整为：

- `llm → core/ports`：接口和 DTO；
- `llm → core/claims`：结构化 Claim 契约；
- `llm → core/synth`：无副作用的本地抽取纯函数；
- `llm` 禁止依赖 `core/plan`、`core/apply`、`core/lint`、`core/slice` 和 `storage`。

该规则已由 dependency-cruiser 强制执行。

### 与计划的偏差

| 偏差 | 原因 |
|---|---|
| 尚未把 Claim/Evidence 写入 SQLite | S4 只交付适配与候选链路；持久化需与 S5 裁决模型一起设计 |
| 缓存先实现内存版 | 先验证缓存语义与契约；跨进程磁盘缓存留给 S5/S6 |
| 冲突目前由 core 纯函数检测，尚未进入 LintIssue 表 | S4 不改变 apply 主流程；接入裁决队列留给 S5 |
| 未访问真实 Provider | 所有测试使用 fake fetch，避免密钥、网络和费用风险 |

### 本阶段未做

- 不自动接受或拒绝 Claim。
- 不把模型候选写入 Markdown。
- 不在查询、浏览或 GET API 路径触发模型。