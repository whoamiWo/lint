# S7.153：doctor 可接管遗留进行中日志

## 问题

inspect 为防止并发恢复拒绝 writing/indexed，但 blocker 要求先 doctor --recover；该命令同样被 failed_unsafe 门禁拒绝，没有命令能接管进程退出后的遗留运行。

## 变更

- 已实现：CLI doctor --recover 在工作区锁内检测到遗留 writing/indexed 时先 markFailed，再重新 inspect；普通 API inspect 不开放此操作。
- 已补回归：遗留 writing 通过 doctor --recover 完成索引重建并进入 recovered。

## 验证

- 红测修复前：CLI exit 2。
- doctor 10 tests；全量 158 个文件，744 tests；typecheck 通过。

## 不做项

- 不自动按时间猜测日志过期；恢复由显式 doctor --recover 与工作区锁保护。
