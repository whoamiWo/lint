# S7.178：把 0.3.1 之后 67 个提交收成 0.3.2

## 背景

`git log 228206f..HEAD` 有 **67 个提交**（30 个 `fix:`、4 个 `test:`、3 个 `chore:`、2 个 `docs:`，
其余是一批 S7.1xx 加固）。全部发生在 `release: LintWiki 0.3.1` 之后。

问题是版本号没动过：`packages/core/src/version.ts` 还是 `0.3.1`，绿色包 manifest、
`/health`、`--version`、`/api/status` 都读这一个来源，所以它们一致地报了一个
**不再代表当前代码**的版本。

后果很具体：用户报问题时说「我用 0.3.1」，你无法知道那是发布的 zip，还是本地构建的
「0.3.1 + 67 个修复」。路径逃逸、嵌套事务、恢复记录校验这些修复都必须能对上是哪一版。

## 变更

1. `packages/core/src/version.ts`：`APP_VERSION` `0.3.1` → `0.3.2`。
   **不动编译器版本**（`compilerVersion` 在别处），已有预览计划不会因应用版本变化失效。
2. 新增 `docs/release/notes-0.3.2.md`：从 67 个提交归纳成 6 类，而不是逐条罗列 ——
   逐条罗列会把「拒绝越界路径」写 12 遍，读者抓不到重点。
   同时给升级路径、验证数字、SHA256。
3. `docs/release/windows.md`：升级段落加 0.3.2 一行，说明无需手工迁移。
4. 重新构建绿色包、跑 `verify:portable`、生成 ZIP 与 SHA256，把真实值写回说明。

## 验证

- `corepack pnpm release:zip`：打包 + 自检（含 S7.175 加的配置诊断）+ 便携包验证 + 出 zip。
- `./dist-portable/node.exe ./dist-portable/lintwiki.mjs --version` 必须输出 `0.3.2`。
- `manifest.json` 的 `app` 与 `--version` 一致（自检里已有这条断言，这次正好验证它真的会拦）。
- `corepack pnpm check` 全绿。
- 生成的 `.sha256` 与 `Get-FileHash` 结果一致（脚本自己算一遍对比）。

## 不做项

- 不写 `0.3.2` 的逐条 changelog。用户读发布说明是为了判断「我要不要升级」，
  不是来核对提交历史。
- 不改 `package.json` 的 `0.0.0`：它是 workspace 私有包版本，从不对外暴露，
  真正的版本唯一来源是 `version.ts`，两处都写反而会漂移。
- 不因为「有未提交改动」顺手扩范围。这一轮只做版本与说明，代码不动 ——
  版本号变更如果混着功能改动，出现回归时无法二分。
