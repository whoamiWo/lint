# S7.185 规模与首次使用验证

## 起因

前一轮修完冲突基线后，要回答两个还没有数字的问题：

1. 真实规模（上千个来源文件）下，预览与应用的时间是多少、要不要多轮；
2. 全新工作区（`wiki/` 目录还没建）第一次预览能不能走通。

## 一、2000 页规模的实测

做法：`tools/fixture-gen.ts` 生成 2000 个来源 → 放进 `sources/` → 用绿色包
`node dist-portable/lintwiki.mjs` 跑 `preview --json` 与 `apply --plan <id>`，按秒表记时。

| 步骤 | 耗时 | 结果 |
|---|---|---|
| preview（第 1 批） | 2412 ms | scanned 2000，pages 200（create），claims 400 |
| apply（第 1 批） | 9217 ms | 写 200 个页面 + 全库 Lint |
| preview（第 2 批） | 3022 ms | pages 200（create），warning 变成「还有 1600 个」 |
| apply（第 2 批） | 10522 ms | Lint 覆盖的页面从 200 增到 400 |

结论：

- 分批是既有设计（`build-plan.ts:300` `batchLimit = config.batch.maxPagesPerBatch`，默认 200），
  超限时有明确 warning，`apply` 后再次预览会继续下一批；
- 时间随页面总量上升（apply 每轮都跑全库 L0 Lint），2000 页约需十来轮、两分钟左右；
- 这个行为此前**没有任何文档提到**，用户导入 2000 个文件只看到 200 个页面，很容易以为丢数据。

处理：`docs/release/windows.md` 新增「一次导入很多文件时」一节，写清默认批大小、如何继续、如何调大、
以及本机量级。

## 二、首次使用（`wiki/` 目录尚不存在）

用 20 个来源、`pageMapping.strategy = directory`、**不建 `wiki/`** 直接预览：

```
配置有误，无法继续。（页面路径指向 Wiki 外。）
```

根因在 `packages/core/src/fs/path-guard.ts` 的 `isRealPathWithin`：

```ts
const realParent = real(parent);            // ← wiki/ 不存在时返回 undefined
if (realParent === undefined) return false; // ← 于是每个页面都判成越界
const realChild = nearestRealPath(child, real);
```

`nearestRealPath` 只用在 child 一侧（「目标文件尚不存在」已被处理过），parent 一侧仍要求真实存在。
全新工作区里 `wiki/` 正是那个不存在的目录，于是首屏就撞上一个和用户操作毫无关系的错误。

修复：parent 也走 `nearestRealPath`（向上找最近的真实祖先，再把不存在的段拼回）：

```ts
const realParent = nearestRealPath(parent, real);
```

安全性不变：`isWithinPath(parent, child)` 的字面检查仍在前一步拦住 `..` 与 `wiki-evil` 这类兄弟前缀；
parent 不存在时也无法在其中放置符号链接。

## 三、验证

- 新增 `packages/core/tests/path-guard-realpath.test.ts` 两个用例（首次导入放行、parent 不存在时仍拦住越界），
  修复前第一条红、修复后 13 条全绿（含既有 path-guard / repair-path-escape）；
- 源码端复现：不建 `wiki/` 的 20 页工作区，`pnpm cli preview` 正常列出「新建 note-N」；
- `corepack pnpm check` 全绿；
- 绿色包重建后复验同一场景。

## 四、顺带记录（未处理）

- `apply --help` / 子命令级 `--help` 不支持，只认顶层 `lintwiki --help`；
- 冲突路径下的测试用例失败时耗时 ~7.3s（通过时 ~1.2s），未深究。
