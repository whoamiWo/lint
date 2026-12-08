# S7.145：抽取缓存绑定实际正文

## 背景

缓存键只信任调用方传入的 contentHash，不包含 `content`。同一来源路径若 hash 陈旧或计算错误，不同正文会复用旧抽取结果。

## 变更

- `packages/llm/src/cache.ts`：缓存键纳入正文 SHA-256，保留现有 contentHash 以隔离来源版本。
- `packages/llm/tests/cache-s744.test.ts`：不同正文即使 contentHash 相同也必须重新抽取。

## 验证

- 修复前及移除修复后：新增回归报 `expected '# A\n' to be '# B\n'`。
- LLM 9 文件、48 测试通过；全量 158 文件、734 测试通过。
- `corepack pnpm typecheck`、Web 构建、便携包构建与干净环境验证通过。

## 不做项

- 不改变缓存接口、TTL、降级结果不缓存策略或调用方 contentHash 契约。
