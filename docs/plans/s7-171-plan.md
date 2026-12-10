# S7.171：补齐四条只读路由的行为测试

## 问题

`apps/server/src/routes.ts` 有 21 条 API 路由，其中四条没有任何测试：

- `GET /api/workspace`
- `GET /api/issues/:id`
- `POST /api/scan`
- `GET /api/runs`

这四条恰好都是「别人会依赖、但没人验证」的位置：工作区信息决定首次启动向导是否弹出，单条问题详情是裁决入口的前置读取，scan 是索引收敛的唯一入口，runs 是恢复面板的数据源。它们出错不会让测试变红，只会让界面安静地显示错误的空状态。

同时 `docs/plans/s7-audit-hardening-plan.md` 的「仍未闭环」清单已经过时：第 6 条仍写着「全文搜索」未实现，而 S7.45 已经做了 FTS5 + CJK 逐字分词。会让下一次判断从错误的前提出发。

## 变更

- 新增 `apps/server/tests/routes-coverage-s7171.test.ts`，覆盖上述四条路由的正常与异常分支。
- 修正 `docs/plans/s7-audit-hardening-plan.md` 的过时条目，并标注剩余项的当前真实状态。

## 验证

- 定向：`corepack pnpm vitest run apps/server/tests/routes-coverage-s7171.test.ts`
- 全量：`corepack pnpm check`

## 不做项

- 不改任何路由实现。测试只记录当前行为，发现缺陷另开一轮。
- 不新增 API，不给 `GET /api/workspace` 增加配置全文回显。
- 不引入组件渲染测试；Web 侧仍只测纯函数。

## 补测时发现的缺陷（不在本轮修）

- `apps/server/src/workspace.ts:38` 用同一个 `CONFIG_INVALID` 同时接住「JSON 语法错」
  与「schema 校验失败」，用户写错字段名时会看到「配置文件不是合法的 JSON」，
  而文件其实是合法 JSON。应区分两者并回显 zod 的字段路径。
- ~~自动区块的结束标记必须带与开始标记相同的 `key`，只写 `<!-- wiki:auto:end -->` 时
  该区块被算作 0 个，不会报 `AUTO_BLOCK_MALFORMED`。~~
  撤回，此条不成立：探针读错了字段名（`ParseBlocksResult` 是 `errors`，写成了 `issues`），
  导致每行都打印 0。真实行为是 `MISSING_KEY` + 行号，`replaceBlockContent` 抬
  `BLOCK_MALFORMED` 拒绝写入。详见 `docs/plans/s7-172-plan.md`。
