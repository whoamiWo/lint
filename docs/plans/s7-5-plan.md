# S7.5 恢复命令与 apply 部分成功语义

状态：已完成第一轮

## 已完成

### Recovery inspect

新增 `packages/core/src/recovery/inspect.ts`：

- 比较 journal 的 beforeHash / afterHash / currentHash；
- 识别 before、after、changed、missing、invalid_path；
- 检测残留 `*.lintwiki-tmp-*`；
- 输出 recoverable / not_applied / failed_unsafe / completed；
- 路径越界和人工二次修改禁止自动恢复。

### doctor 命令

支持：

```bash
lintwiki doctor --root <workspace>
lintwiki doctor --root <workspace> --json
lintwiki doctor --root <workspace> --run <id> --recover
lintwiki doctor --root <workspace> --run <id> --mark-completed
```

当前安全恢复语义：

- 文件等于 afterHash：可以收口 journal，不覆盖 Markdown；
- 文件等于 beforeHash：提示重新 preview/apply；
- 文件是其他 hash：`failed_unsafe`，拒绝恢复；
- 普通 doctor 只读。

### apply journal 接入

- apply 写入前创建 journal；
- 每个文件写成功后记录 `written`；
- 文件/索引阶段异常写入 `failed_recoverable`；
- 文件和索引完成后标记 `completed`；
- 不删除 journal，便于审计。

### 测试与验证

- `pnpm check`：**115 模块 / 359 依赖，0 违规，35 文件 / 218 测试全绿**。
- 真实 apply 后运行 doctor：正确报告 `completed`。
- `doctor --json` 输出稳定 JSON，可供后续 UI 使用。
- 新增 recovery inspect、doctor、恢复安全边界测试。

## 尚未完全完成

- 当前 `--recover` 对 afterHash 文件主要完成 journal 收口和状态确认；尚未自动重建完整 Source/Page/Block/Lint 索引。
- `failed_recoverable` 的继续恢复仍需要进一步接入数据库重建流程。
- apply 后 Lint 阶段失败时，journal 与 CLI 的 partial success 展示还需更细化。
- Windows 真实 Ctrl+C 和权限异常仍需干净虚机验证。

## 下一步

1. 将 `doctor --recover` 接入索引重建和全库 L0 Lint；
2. ApplyResult 增加 `indexUpdated`、`lintUpdated`、`requiresDoctor`；
3. 对 SQLite/WAL/JSONL 增加异常中断恢复测试；
4. Windows 绿色包中验证 doctor 和 Ctrl+C。
