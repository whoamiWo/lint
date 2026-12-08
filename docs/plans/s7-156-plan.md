# S7.156：调用级模型贯穿远端执行

## 问题

S7.155 后缓存按 input.model 隔离，但三个远端适配器仍发送 options.model，基类也按 options.model 计价和写 provenance，造成缓存键与实际请求不一致。

## 变更

- 已实现：新增有效模型辅助函数，三个请求体、定价、inputHash、provenance 共用 input.model ?? options.model。
- 已补回归：OpenAI 请求体、provenance 和计价使用覆盖模型。

## 验证

- 修复前请求模型：gpt-4o-mini，预期 gpt-4o。
- LLM 包 9 个文件，50 tests；typecheck 通过。

## 不做项

- 不更改 ProviderConfig 或新增公开配置项。
