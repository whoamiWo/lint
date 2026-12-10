# S7.176：给所有测试清理加 Windows 重试，收掉一个已修一半的老坑

## 背景

S7.173 跑 `corepack pnpm check` 时挂过一次，唯一线索是某文件的 `afterEach`：

```
     11| afterEach(async () => {
       | ^
     12|   await Promise.all(
     13|     directories.splice(0).map((path) =>
```

这是 Windows 上删临时目录时 `EBUSY/EPERM`（SQLite 的 `-wal`/`-shm` 还没释放完）。
连跑 4 次全量都没再复现，具体是哪个文件也没抓到 —— 日志被 `tail` 截断了。

查下来这不是没人管的问题，而是**已经修过、只修了一部分**：

```text
含 recursive: true, force: true }  的测试文件：44 个
其中已经带 maxRetries/retryDelay  的：      55 个（写法不同，不重叠）
```

`tools/spike-package/self-check.mjs` 里也早就写着 `maxRetries: 10, retryDelay: 50`。
同一个坑在三处有答案，其中两处落地了，第三处（44 个测试文件）没有。

## 变更

把这 44 个测试文件里的清理统一加上 Node 的 Windows 重试参数：

```text
{ recursive: true, force: true }  →  { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }
```

只改测试，不动生产代码。`rm(filename, { force: true })`（非递归、单个文件）不动：
没有 `recursive` 的删除不涉及目录句柄竞争。

## 验证

- `corepack pnpm check` 连跑 3 次，每次都要 170 文件 / 815 测试全绿。
- 记录 3 次耗时，确认重试没有把套件拖慢（重试只在失败时生效，正常路径零成本）。

## 不做项

- 不改 `afterEach` 的结构（`Promise.all` + `splice`）。它现在是对的。
- 不追查那次失败的元凶。加了重试后它不再有观测价值，且没抓到日志就断言
  「是 X 文件」属于编故事。
- 不把这套重试抽成公共 `cleanup()` 工具函数。44 处一行常量比新增一个跨包导出便宜，
  而且测试文件本来就该零依赖、能被单独复制出去跑。
