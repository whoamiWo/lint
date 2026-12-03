# S7.61：按来源替换候选结论的原子性

## 背景

`persistNormalizedClaims` 先删除来源旧记录，再插入新记录。第二条插入失败时，旧记录已经永久删除。整页 entries 替换此前已事务化，但候选来源替换仍有同样问题。

## 变更

| 文件 | 变更 |
| --- | --- |
| `packages/core/src/ports/store.ts` | 增加可选 `replaceClaimsForSource` 原子端口 |
| `packages/storage/src/store.ts` | 用 `BEGIN IMMEDIATE` 包裹来源删除和 upsert，失败回滚 |
| `packages/core/src/claims/persist.ts` | 优先调用原子端口；其他 StorePort 保留旧行为兼容 |
| `packages/storage/tests/source-claims-atomic-s761.test.ts` | SQLite 触发器制造第二条插入失败，验证旧记录仍在 |

## 验证

- 修复前：`store.replaceClaimsForSource is not a function`。
- 修复后：插入失败，记录仍只有 `old`。
- 临时还原实现、保留测试，重新失败；恢复后通过。
- typecheck、139 文件/646 测试、Web build、build-portable、verify-portable 全部通过。

## 不做项

- 没有修改 claimKey、来源标注或裁决迁移公式。
- 其他 StorePort 实现未提供原子端口时继续使用旧接口，兼容性保留；生产 SQLite 路径已覆盖。
