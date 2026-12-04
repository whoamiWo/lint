# S7.103：空 issueId 明确输入错误

## 背景

`/api/issues//adjudicate` 提取空 ID 后查询数据库，返回泛化 404；该 URL 实际是缺失必填参数，应稳定返回 400。

## 变更

- 路由解析 issueId 后，空字符串返回 CONFIG_INVALID `{ field: 'issueId' }`。
- 新增空路径段回归。

## 验证

- 151 个测试文件、698 个测试通过；类型、依赖边界、覆盖映射及便携验证通过。
- 首次全量运行中 serve.test.ts 清理 hook 超时一次；该测试单独重跑及第二次全量均通过。
