# S6 计划：集成验收、Windows 绿色包与发布收口

状态：已完成（仅 S6）

## 目标

完成发布阻断测试、Windows x64 绿色包、自检、浏览器启动和恢复文档。不新增业务能力。

## 交付物

| 模块 | 交付 |
|---|---|
| `tools/spike-package` | 绿色包构建、自检、产物检查 |
| `apps/cli/src/commands/serve.ts` | `--no-open`、`--self-check`、安全启动参数 |
| `apps/server` | 静态资源与 API 启动回归 |
| `tests` | 崩溃安全、重复裁决、范围透明、恢复等发布阻断测试 |
| `docs/release/windows.md` | Windows x64 安装/启动/升级说明 |
| `docs/recovery.md` | 索引重建、plan 失效、区块冲突、裁决恢复 |

## 发布阻断验收

1. 人工区字节不变。
2. 手改自动区块拒绝覆盖。
3. plan stale 拒绝写入且零文件变化。
4. 原子写入失败不产生截断文件。
5. 重复 apply 不重复写入。
6. 标记损坏不写入。
7. 无模型配置仍能扫描、预览、应用、Lint。
8. 来源删除不自动删除 Wiki 页面。
9. JSONL 裁决可在删除 SQLite 后恢复。
10. 证据变化能重新打开问题。
11. 检查范围透明，checked/unchecked 数量准确。
12. 重复裁决不造成状态漂移。

## 分发形态

P0 采用 Windows x64 ZIP 绿色包：内含 `node.exe`、bundle、启动脚本和 Web 资源。当前不承诺单 exe；单 exe 是后续优化。

## 启动行为

- `lintwiki serve --root <workspace>`：生成一次性 token，绑定 `127.0.0.1`。
- 默认尝试打开系统浏览器。
- `--no-open` 禁止任何浏览器调用，适合测试和服务器环境。
- `--self-check` 只做运行时、目录、SQLite、静态资源检查，不启动长驻服务。

## 本阶段不做

- 不新增 Claim 业务功能。
- 不新增多人协作、搜索、Git、Obsidian 插件。
- 不把 ZIP 绿色包包装成单文件应用。

---

## 实际执行记录（S6 完成）

### 真实命令与结果

| 命令 | 结果 |
|---|---|
| `corepack pnpm check` | **通过**：107 模块 / 312 依赖，0 违规，30 文件 / 189 测试全绿 |
| `pnpm --filter @lintwiki/web build` | 成功：Web production 资源生成 |
| `node tools/spike-package/build-portable.mjs` | 成功，绿色包自检通过 |
| 绿色包 `--version` | `0.2.0` |
| 绿色包 `serve --self-check` | SQLite 正常、Web 资源存在、自检通过 |
| 绿色包 `preview --json` | 干净工作区成功，1 页面 / 12 tokens |
| `LintWiki.cmd` / `自检.cmd` | 已生成并写入产物目录 |

### 发布阻断测试

已覆盖并通过：人工区保护、手改区块保护、stale 拒写、原子替换、重复 apply、无模型路径、来源删除保留页面、标记损坏、裁决 JSONL 恢复、证据快照变化、检查范围、重复裁决。

### 重要语义修正

“人工区不变”只适用于**已有 Wiki 页面在增量编译中的更新**。首次创建不存在的页面时没有既有人工区，系统会按页面骨架创建；发布阻断测试已调整为：先创建页面，再添加人工段落，再修改来源，验证人工段落逐字节保留。

### 打包结论

P0 最终采用 Windows x64 ZIP 绿色包，而非单 exe：

- 自带 `node.exe`，用户不需要安装 Node/pnpm。
- 自带 `lintwiki.mjs`、`web/`、`LintWiki.cmd`、`自检.cmd`。
- 运行时约 82 MiB，整体未压缩；单 exe 作为后续优化。
- `serve --no-open` 可用于自动化/受限环境；默认服务尝试打开浏览器。

### 修复的发布缺陷

1. bundle 后 server 的独立 main 与 CLI main 同时执行：移除 server/index 的副作用入口，新增独立 `server/main.ts`。
2. 绿色包 Web 资源目录与工作区目录不同：新增 `--web-root`，启动脚本传入包内 `web/`。
3. CLI `serve` 增加 `--self-check` 与 `--no-open`，支持发布自检和无浏览器环境。

### 未完成但明确不阻塞 P0

- 单 exe 打包。
- macOS/Linux 构建。
- 全文搜索、Git 集成、Obsidian 插件。
- Claim/Evidence 独立 UI。