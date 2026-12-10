# S7.172：撤回一条误报的缺陷，并补上它掩盖的真实缺口

## 背景

S7.171 补测结束时，我报告了两个"缺陷"。其中之一是：

> 自动区块的结束标记必须带与开始标记相同的 `key`：`<!-- wiki:auto:end -->` 缺 key 时
> 该区块被算作 0 个，不报 `AUTO_BLOCK_MALFORMED`。

复核后确认这条**不成立**，是我的测量错误。当时用的探针写成：

```ts
const r = parseBlocks(text);
console.log('blocks:', r.blocks.length, 'malformed:', (r.issues ?? []).length);
```

`ParseBlocksResult` 的字段名是 `errors`，不是 `issues`。`r.issues` 恒为 `undefined`，
`?? []` 把它补成空数组，于是每一行都打印 `malformed: 0`。真实输出是：

```text
blocks: 0 errors: [{"code":"MISSING_KEY","line":9,"message":"自动区块结束标记缺少 key。"}]
replace 抛错: BLOCK_MALFORMED {"blockKey":"entries","errors":[{"code":"MISSING_KEY","line":9}]}
```

行为本来就是安全且可定位的：区块不计入 `blocks`，错误带行号，`replaceBlockContent`
见 `errors` 非空直接抛 `BLOCK_MALFORMED`，写入被拒、文件字节不变。S7.170 的
`B6 标记损坏时拒绝写入且文件不变` 已经证明了同一条不变量的另一半。

三个数据点连起来看，是同一个毛病的第三次发作：`grep` 截断导致把 793 个测试读成 321 个；
在已有实现上重写一遍 S7.9–S7.17；现在是把不存在的字段当成空数组，然后用空数组下结论。
共同点不是粗心，是**先有结论再找证据**——三次都发生在"我想发现点什么"的语境里。

## 变更

1. `docs/plans/s7-171-plan.md` 的缺陷清单：第一条保留（那是真的），第二条撤回，
   写明测量错误与正确输出，避免下一轮把它当真去"修"，反而破坏正确行为。
2. `packages/core/tests/block.test.ts` 补两条用例，锁住这次被误判的路径：
   - 只有结束标记缺 `key` 时，`blocks` 为空、`errors` **恰好**一条 `MISSING_KEY`、
     行号指向结束标记所在行（现有用例把 start 和 end 一起写成缺 key，实际产生
     `MISSING_KEY` + `ORPHAN_END` 两条，只用 `toContain` 断言，分辨不出是哪条）。
   - `replaceBlockContent` 对同一输入抛 `BLOCK_MALFORMED`，`details.blockKey` 为请求的 key。

## 验证

- `corepack pnpm vitest run packages/core/tests/block.test.ts`
- `corepack pnpm check`：期望 168 文件 / 806 测试（新增 2 条）。

## 不做项

- 不改 `parseBlocks` 的任何行为。它现在是对的。
- 不给 `routes.ts:314` 的页面展示补区块错误回显——UI 少显示一段内容不涉及写入，
  真要做得和 `AUTO_BLOCK_MALFORMED` 问题列表一起去重，属于另一轮。
- 不追溯修改 S7.170 之前的报告措辞。
