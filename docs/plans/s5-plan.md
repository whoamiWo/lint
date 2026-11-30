# S5 计划：本地 Web UI、裁决闭环与 Claim 持久化

状态：已完成（仅 S5）

## 目标

让普通用户不依赖终端完成：选择工作区 → 扫描 → 预览变更 → 查看 diff → 应用 → 查看问题 → 裁决。

## 边界

- UI 是默认入口，CLI 是高级入口。
- UI 不直接读写 Markdown/SQLite，全部通过本地 server API。
- GET/read 路径不调用模型。
- 裁决写入 `.lintwiki/adjudications.jsonl`，SQLite 只做索引。
- 不做多人协作、云同步、搜索和 Obsidian 插件。

## 交付物

| 模块 | 内容 |
|---|---|
| `apps/server/src/routes` | status、scan、preview、plans、apply、issues、pages、adjudications、open |
| `apps/server/src/workspace.ts` | 工作区路径校验、配置加载、服务组装 |
| `packages/core/src/adjudication` | JSONL 追加事件、重放、状态折叠 |
| `packages/core/src/claims/persistence` | Claim/Evidence/Conflict 的可重建索引接口 |
| `apps/web/src/api.ts` | 本地 API 客户端 |
| `apps/web/src/components` | 健康面板、编译审查、问题详情、裁决、页面详情 |
| 测试 | API 集成、JSONL 重放、GET 零模型、UI build |

## P0 页面

1. 健康面板：Error/Warning/Info、待预览来源、最近运行、检查范围。
2. 编译审查：页面/区块动作、old/new diff、冲突/跳过原因、应用确认。
3. 问题详情：规则、严重度、定位、证据、建议、静音/裁决。
4. 页面详情：只读 Markdown、自动区块状态、来源、链接、问题、外部打开。

## API

`GET /api/status`、`POST /api/scan`、`POST /api/preview`、`GET /api/plans/:id`、`POST /api/plans/:id/apply`、`GET /api/issues`、`GET /api/issues/:id`、`POST /api/issues/:id/adjudicate`、`GET /api/pages`、`GET /api/pages/:pageKey`、`POST /api/open`、`GET /api/runs`。

## 裁决事件

事件字段：`id`、`targetType`、`targetKey`、`decision`、`actor`、`note`、`evidenceSnapshotHash`、`createdAt`。事件只追加；SQLite 删除后从 JSONL 重放。

## 验收标准

1. 无终端完成扫描、预览、应用。
2. UI 不直接 import storage 或 llm。
3. GET API 不触发 Provider。
4. UI diff 与 CLI JSON 结果一致。
5. stale 返回 409，UI 禁用应用按钮。
6. 每条问题可定位到 pageKey、blockKey/claimId、行号。
7. 裁决追加写入 JSONL；重建 SQLite 后状态恢复。
8. `pnpm check`、Web build、API 集成测试全部通过。
9. S0–S4 测试不回归。

## 本阶段不做

- 不实现模型自动触发、自动裁决或多人协作。
- 不做完整搜索、Git commit 集成、Obsidian 插件。
- 不把 UI 状态复制成第二份内容真源。

---

## 实际执行记录（S5 完成）

### 真实命令与结果

| 命令 | 结果 |
|---|---|
| `corepack pnpm typecheck` | 通过 |
| `corepack pnpm depcruise` | 102 模块 / 296 依赖，0 违规 |
| `corepack pnpm test` | **28 文件 / 176 测试全绿** |
| `corepack pnpm check` | 通过 |
| `corepack pnpm --filter @lintwiki/web build` | 成功：155.6 KB JS / 9.6 KB CSS |
| API 集成测试 | 8 项通过：鉴权、status、preview/apply、stale、裁决重启恢复、页面详情、404 |

### 已实现

- 本地 API：status、scan、preview、plans、apply、issues、pages、adjudicate、runs。
- 服务可选择性提供 Vite 构建静态资源；静态壳免 token，数据 API 必须 Bearer token。
- CLI 新增 `serve`：生成随机 token，提示本地访问地址和工作区。
- React + Tailwind UI：健康面板、变更审查、diff、问题列表、问题详情、页面详情、裁决面板。
- JSONL 裁决追加、重放、最后事件折叠、证据快照变化检测。
- 裁决状态映射：accept/reject/merge → resolved，defer → open，mute → muted。
- 页面详情显示自动区块、来源、链接和只读 Markdown。
- 读路径守卫：server/web 源码不引用 llm；GET 路由不调用 Provider；Web 不直接读文件/SQLite。

### 架构调整

CLI 的 `serve` 需要启动 Node server，因此允许 `apps/cli → apps/server` 作为组合根依赖；dependency-cruiser 禁止 web 依赖任意其他 app，CLI 只能依赖 server，避免横向耦合。

### 已知限制

- 页面选择目前通过 pageKey 输入，尚未做完整页面搜索。
- `POST /api/open` 暂返回路径/页面信息，不执行任意系统命令，避免本地服务被滥用。
- 服务尚未自动打开系统浏览器；S6 打包启动器补齐。
- UI 尚未接入 Claim/Evidence 专用视图；候选抽取由 CLI `extract` 提供。
- 裁决 JSONL 已持久化，但 apply 阶段对 reject/mute 的自动过滤将在 S6 的一致性回归中补强。

### 本阶段未做

- 不做多人协作、云同步、搜索、Git 集成、Obsidian 插件。
- 不在浏览页面或 GET API 时触发模型。