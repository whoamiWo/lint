# S7.155：抽取缓存包含实际模型

## 问题

ExtractionInput 支持调用级 model，但缓存键只用包装器 model；同一正文切换 input.model 时会命中另一个模型的抽取结果。

## 变更

- 已实现：缓存键使用 input.model ?? wrapper model，并优先保留调用级模型。
- 已补回归：两个 input.model 不共享结果。

## 验证

- 修复前新回归：expected 1 to be 2。
- 缓存与降级定向：7 tests；typecheck 通过。

## 不做项

- 不改变缓存持久化接口与降级结果不缓存策略。
