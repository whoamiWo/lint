# S7.52：失败可见与存储原子性

## 修复

1. CLI 的损坏 `config.json` 现在映射 `CONFIG_INVALID`，不泄漏 `SyntaxError`。
2. `upsertClaims({replace:true})` 的删除、更新、插入放入同一 `BEGIN IMMEDIATE` 事务；任一插入失败回滚，旧结论不会先被永久删除。
3. `rebuildSearchIndex` 整份重建放入一个事务，避免清空后逐条提交造成部分索引。
4. `finishRun` 检查 SQLite 受影响行数；未知 runId 映射 `DB_ERROR`，不再假装完成。
5. `NodeSqliteDatabase.runSync` 返回受影响行数，保留既有调用兼容性。

## 验证

- 触发器制造第二条 claim 插入失败：修复前旧 claim 消失，修复后保持 `old`。
- 未知 runId：修复前 resolved，修复后 `DB_ERROR`。
- CLI 配置损坏测试移除实现后复红。
- typecheck、134 文件/640 测试、Web build、build-portable、verify-portable 全部通过。

## 测试边界

FTS 是虚拟表，SQLite 禁止在其上创建触发器；Node 22.19 没有 `DatabaseSync.setAuthorizer`。因此保留正常重建测试，不把未实际制造回滚的测试当作失败注入证明。FTS 事务与 claim 使用同一显式事务模式，后续可用 storage 数据库端口故障注入进一步覆盖。
