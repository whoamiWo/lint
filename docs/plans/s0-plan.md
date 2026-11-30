# S0 计划：工程基线与契约冻结

状态：已完成（仅 S0；未实现后续阶段功能）

## 目标

建立可重复安装、类型检查、测试和架构依赖检查的工程骨架；冻结错误码、配置、Markdown 写回与本地服务边界。此阶段不实现知识摄取、SQLite schema、编译、LLM 或 Wiki 写入。

## 文件树

```text
E:/ai/lint/
  package.json
  pnpm-workspace.yaml
  pnpm-lock.yaml
  tsconfig.base.json
  vitest.config.ts
  .dependency-cruiser.cjs
  .gitignore
  .npmrc
  apps/
    server/          # 最小 /health，本地绑定
    web/             # Vite + React + Tailwind 冒烟页
    cli/             # CLI 入口占位
  packages/
    core/            # 错误码、配置 schema、Markdown 区块契约与 DatabasePort
  tools/
    fixture-gen.ts
  docs/
    plans/mvp-implementation-plan.md
    plans/s0-plan.md
    adr/ADR-001..005.md
```

实际创建的文件以本阶段必要最小集为准；不为未来阶段创建空模块。

## 实施顺序

1. 确认 Node/Corepack/pnpm 状态；准备 workspace 元数据。
2. 创建 package 边界、TypeScript/Vitest/dependency-cruiser 配置及脚本。
3. 先写契约测试：配置校验、错误码映射、Markdown 区块边界及原文保真。
4. 实现最小配置/错误码/区块解析契约。
5. 建立本地健康服务与 Web 冒烟页。
6. 创建确定性 Markdown fixture 生成工具。
7. 执行正向测试和反向守卫测试；反向测试临时注入错误后必须恢复文件。

## 验收标准

1. `pnpm install` 成功，提交锁文件。
2. `pnpm typecheck`、`pnpm test`、`pnpm depcruise` 成功。
3. 临时引入 core 到 apps 的越界 import，dependency-cruiser 失败；恢复后通过。
4. 临时引入类型错误，typecheck 失败；恢复后通过。
5. 临时引入失败测试，test 失败；恢复后通过。
6. 区块相关测试覆盖 CRLF、BOM、中文、代码块伪标记、多个区块、错序；解析/空替换不得改变原始字节。
7. server 只绑定 `127.0.0.1`；健康路由要求本地启动 token；未授权请求返回 401。
8. Web 冒烟页能展示 `/health` 返回结果。
9. fixtures 使用固定种子生成，测试执行不修改 fixtures。
10. 本阶段不创建 SQLite schema、不触发模型调用、不写 Wiki 页面。

## 执行边界与已知限制

- 目录当前没有 Git 仓库；本阶段不擅自 `git init`。fixture 不变性先用哈希校验，不依赖 Git。
- 若 Corepack 可用，优先用 Corepack 准备 pnpm；若需全局安装或提升权限，暂停并说明，不绕过授权。
- S0 仅验证 `/health` 冒烟，不实现完整 API、身份认证体系或产品 UI。
- 本阶段实际执行的命令及结果在交付时如实列出，未执行项明确标注。

## 实际执行记录（S0 完成）

### 与计划的偏差（均已同步到主计划）

| 偏差 | 原因 |
|---|---|
| 未创建 `packages/storage`、`packages/llm` | 避免假边界；`DatabasePort` 先定义在 `packages/core/src/index.ts`，S1 再拆包 |
| 未使用 `vitest.workspace.ts` 或 `test.projects` | `workspace` 文件已废弃；S0 只有 node 环境，单根配置 + include 过滤足够；S5 引入浏览器环境时再上 projects |
| 新增 `tsconfig.json` | `tsx` 与部分工具默认读根 `tsconfig.json`，`tsconfig.typecheck.json` 无法被自动发现 |
| `check` 脚本内联三条命令 | 本机 `pnpm` 不在 PATH（需 `corepack pnpm`），嵌套 `pnpm` 调用会失败 |
| `fixture-gen` 改为确定性 LCG 生成器 | 保证同 seed 输出逐字节一致，可做 fixture 不变性校验 |

### 真实命令与结果

| 命令 | 结果 |
|---|---|
| `corepack prepare pnpm@10.34.9 --activate` | 成功，`pnpm -v` = 10.34.9 |
| `corepack pnpm install` | 成功，安装 214 个包，生成 `pnpm-lock.yaml` |
| `corepack pnpm typecheck` | 通过（首次因 `forEach` 内 `continue` 报 TS1107，改 `for` 循环后通过） |
| `corepack pnpm test` | 5 个文件 / 34 个测试全部通过，1.18s |
| `corepack pnpm depcruise` | 19 个模块、18 条依赖，无违规 |
| 反向：core → apps 越界 import | `depcruise` 退出码 1，报 `core-no-apps`；已恢复 |
| 反向：注入类型错误 | `typecheck` 退出码 2，报 1 个 TS 错误；已恢复 |
| 反向：注入失败测试 | `test` 退出码 1；已删除临时测试 |
| `corepack pnpm cli --version` | 输出 `0.1.0`，退出码 0 |
| `corepack pnpm --filter @lintwiki/web build` | Vite 构建成功，产物 145 KB JS / 6.6 KB CSS |
| `corepack pnpm fixture --out ... --count 3 --seed 42` | 生成 3 个文件 |
| 同 seed 两次生成哈希对比 | 完全一致（FIXTURE_DETERMINISTIC_OK） |
| `corepack pnpm check` | 通过（typecheck + depcruise + 34 测试） |

### 未做的事项（按计划）

- 未初始化 Git 仓库（需授权）。
- 未创建 SQLite schema、未实现扫描/编译/apply、未调用任何模型。
- 未对用户 Markdown 做任何读写。
- Web 仅冒烟页，非产品 UI。
