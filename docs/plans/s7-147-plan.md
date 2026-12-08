# S7.147：跳过页面不提交来源状态

## 问题

应用阶段跳过冲突页面，却在索引重建时更新它的来源哈希；下一轮预览认为来源已同步，Lint 也错误关闭未编译与人工区块冲突告警。

## 变更

- `packages/core/src/apply/apply-plan.ts`：重建索引前保存来源记录，重建后仅恢复本次冲突页面来源的真实旧哈希；正常分批写入继续提交磁盘哈希。
- `packages/core/src/lint/run-suite.ts`：Lint 有计划或没有计划时都保留已存在的未编译/人工区块冲突事实，复用原定位与证据避免生成重复问题。
- `packages/core/tests/apply.test.ts`：覆盖冲突应用后的再次预览及全量 Lint，要求来源仍待处理、问题仍 open。

## 验证

修复前新增断言失败：`expected [] to deeply equal [{ path: 'cache.md', kind: 'modified' }]`。

- 相关 apply、分批、多来源、幂等、Lint 测试通过。
- 全量：**158 files / 735 tests**。
- TypeScript typecheck 通过。
- Web production build 通过。
- 便携包构建、无系统 Node 干净环境、真实写入与路径安全验证通过。

## 不做项

- 不自动解决冲突，不改变跳过策略、删除来源逻辑或人工区保护。
