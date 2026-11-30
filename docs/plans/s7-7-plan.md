# S7.7 计划：并发安全、迁移健壮性与发布可追溯

状态：已完成

## 已完成

### 1. 裁决 JSONL 原子追加

- 新增 `adjudicationLine` / `appendAdjudicationToFile`，只追加单行，不再整文件读改写。
- API 裁决改为调用原子追加。
- 测试：50 次并发追加，事件无丢失、无覆盖。

之前的行为：两个请求同时裁决时，后写的会覆盖先写的整份文件。

### 2. SQLite 迁移健壮性

- `meta` 不存在 → 视为版本 0，执行全部迁移。
- `meta` 存在但缺 `schema_version` → 视为版本 0。
- `schema_version` 非法（非整数/负数）→ `DB_ERROR`。
- `schema_version > SCHEMA_VERSION` → `DB_ERROR`，提示"数据库由更新版本创建"，不写任何数据。
- `PRAGMA journal_mode = WAL` 失败 → 降级为 `delete`，记录 `journalMode`，继续可用。
- 新增 4 个迁移测试。

配套：`LintWikiError` 支持 `detailMessage`，在保留错误码与用户主文案的同时补充具体原因。

### 3. 版本 manifest

绿色包现在生成 `manifest.json`：

```json
{ "app": "0.2.0", "node": "v22.19.0", "builtAt": "...", "webEntries": 3 }
```

`self-check.mjs` 校验：

- `manifest.app` 必须等于运行时 `--version` 输出；
- `manifest.node` 必须等于当前 Node 版本。

`/api/status` 现在返回 `versions: { app, node, schema }`。

### 4. 全库 Lint 性能基准

新增 `tools/bench-lint.ts`。实测（本机 Windows、Node 22.19）：

| 页面数 | 总耗时 | 每页平均 |
|---:|---:|---:|
| 1000 | 987 ms | 0.99 ms |
| 5000 | 10200 ms | 2.04 ms |

结论：apply 后全库体检在 1000 页量级不到 1 秒，可以放心作为默认行为。

### 5. 已知警告屏蔽

新增 `silenceKnownWarnings()`：

- 只屏蔽 `ExperimentalWarning` 且消息含 SQLite 的警告；
- 其他警告照常输出到 stderr；
- 仅在 CLI 入口调用，库代码不修改全局状态；
- 新增测试：屏蔽 SQLite、保留其他警告。

实测：打包产物 `--version` 已无实验特性警告噪音。

## 验证结果

- `pnpm check`：**123 模块 / 405 依赖，0 违规，39 文件 / 226 测试全绿**。
- 绿色包自检：`manifest: 0.2.0 / v22.19.0` 通过。
- 性能基准：1000 页 987ms、5000 页 10.2s。

## 仍未完成

1. Windows 真实控制台 Ctrl+C 与权限异常的交互验证（需要干净虚拟机）。
2. 自动 Markdown 回滚（有意不做，恢复策略是只重建索引）。
3. 工作区选择向导、`/api/open` 真正打开编辑器。
4. BlockProvenance 与 Claim/Evidence 持久化。
5. UI 尚未展示 `versions` 与 recovery 状态。
