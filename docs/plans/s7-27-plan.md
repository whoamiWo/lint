# S7.27 计划：首进页面报「配置有误」的根因修复 + 向导默认值

状态：已完成

## 背景

用户报告：启动进入页面，直接提示「配置有误，无法继续。」。
HTTP 实测复现链路：

1. 全新工作区（无 config.json）→ `/api/status` 返回 `needsInit: true`；
2. 但 `/api/issues`、`/api/claims`、`/api/conflicts` 按设计返回 `CONFIG_INVALID`；
3. 旧 `App.refresh()` 用 `Promise.all` 并行拉这 5 个接口，任何一个被拒，
   整批 Promise 都失败 → 所有 `setStatus` 等 setter 都不执行；
4. `status.needsInit` 丢失，初始化向导永远不出现，
   反而在主界面显示红条「配置有误，无法继续。」——正是用户看到的现象。

另发现向导默认 `frontmatter` 策略：普通 Markdown 没有 `wiki_page`，
走完全部流程后所有来源 `unmapped`，用户得到一个空 Wiki 且没有解释。
向导里还提供 `explicit` 选项，但映射表只能在配置文件里手写，
选它等于必得零页面。

## 变更

| 文件 | 内容 |
|---|---|
| `apps/web/src/overview.ts`（新增） | `loadOverview(api)`：先拉 status；`needsInit` 时不再请求被拒接口，直接返回空集合 |
| `apps/web/src/App.tsx` | `refresh` 改用 `loadOverview`；`needsInit` 时清空列表并直接返回 |
| `apps/web/src/components/SetupWizard.tsx` | 导出 `SETUP_DEFAULTS`（strategy: 'directory'）；下拉去掉「显式映射表」，为两种策略加说明 |
| `apps/web/tests/overview.test.ts` | 2 条：未初始化只拉 status（且不抛错）、已初始化汇总全部 |
| `apps/web/tests/setup-defaults.test.ts` | 1 条：默认策略无需前置数据（防回归回 frontmatter） |

## 验证

- 移除修复→测试失败：`loadOverview` 返回 Promise.all 的旧顺序时「未初始化」用例直接抛 ApiError；
- `pnpm check`：168 模块 / 634 依赖 0 违规；66 文件 / 382 测试全绿；
- 绿色包 HTTP 冒烟（全新目录）：status(needsInit) → init(directory) → preview → apply → `/api/pages` 出现 `cache` 页面。

## 本阶段不做

- 不在向导里提供 explicit 编辑（需要配置文件手写，超出向导范围）；
- 不改变服务端「未初始化拒绝数据接口」的设计（保持明确边界）。
