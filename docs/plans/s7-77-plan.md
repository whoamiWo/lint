# S7.77：裁决 API 输入边界

## 背景

issue、claim、conflict 裁决接口会把非字符串 `note/actor` 写入 JSONL 并返回成功；读取端因结构非法而跳过该事件，导致数据库状态与裁决真源分裂。

## 变更

- `apps/server/src/routes.ts`：三个裁决入口共用文本字段校验，在查询目标、写文件和改状态前拒绝非对象 body 及非字符串 `note/actor`。
- `apps/server/tests/claims-api.test.ts`：非法 note 返回 400，而非先落到未知目标的 404。
- `apps/server/tests/api.test.ts`：真实 issue 非法请求不改 open 状态，随后合法裁决仍可完成。
- `apps/server/tests/conflicts-api.test.ts`：非法 note 不创建裁决文件。

## 验证

- 修复前 claim 非法 note 返回 404；issue 非法 actor/note 曾可返回 200 并写入读取端丢弃的事件。
- 修复后三个入口均在写入前拒绝；相关 3 文件 19 测试通过。
- 相关 3 文件 19 测试通过；typecheck、依赖边界、测试可达性、146 文件/662 测试、Web build、build-portable、verify-portable 全绿。
