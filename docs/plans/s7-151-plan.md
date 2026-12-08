# S7.151：journal 更新串行化

## 问题

并发 `markFileWritten` 各自从同一旧快照写回，后写者可能覆盖先写者的 `writtenAt`，让已成功落盘的文件在 journal 中仍为 pending。

## 变更

- 已实现：按工作区与 runId 串行执行 read-modify-write。
- 已补回归：并发标记两个文件后都保留 writeStatus=written。

## 验证

- 修复前并发回归失败：最终只有一个文件为 written。
- 定向恢复 journal：18 tests；全量 158 个文件，741 tests。
- `corepack pnpm typecheck`：通过。

## 不做项

- 不实现跨进程文件锁；当前为单 Node 进程工作区锁。
