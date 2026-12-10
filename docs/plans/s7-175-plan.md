# S7.175：把配置诊断固化进绿色包自检

## 背景

S7.173 修了「配置写错却被告知 JSON 不合法」。修完后我做的是**手工冒烟**：

```text
$ ./dist-portable/node.exe ./dist-portable/lintwiki.mjs preview --root .smoke/ws
配置有误，无法继续。（配置项 providers.model 不合法：使用 openai 时必须指定 model，…）
exit=2
```

这次跑对了，但下一次谁都不会再手打这些命令。打包脚本 `tools/spike-package/build-portable.mjs`
调的是 `tools/spike-package/self-check.mjs`，它检查版本、初始化、SQLite、preview、Web 资源、
manifest —— 唯独不检查错误文案。于是「绿色包里的错误信息到底对不对」只能靠人记得去看。

配置诊断是唯一一类用户**一定会遇到**的错误（每个人第一次都得手写 config.json），
它的文案质量直接决定用户是「改一个字段」还是「删掉重来」。这属于发布前必须自动验证的范围。

## 变更

`tools/spike-package/self-check.mjs` 增加一组用例（在 preview 检查之后、Web/manifest 之前）：

1. 合法 JSON、字段不合法（`providers.default = openai` 且缺 `model`）：
   - 退出码必须为 2
   - 输出必须含 `providers.model`
   - 输出**不得**含 `不是合法的 JSON`
2. 截断的 JSON（`{"sources":"sources",`）：
   - 退出码必须为 2
   - 输出必须含 `不是合法的 JSON`
   - 输出必须含 `第 \d+ 行`
3. 两条都通过后把配置恢复成合法内容，继续原有检查。

新增 `runFailing()` 辅助：`execFileSync` 在非零退出时抛错，从 `error.stdout`/`error.stderr`
取回输出；若命令意外成功则直接抛错，避免「没报错也算过」。

自检结果多一行 `配置诊断  字段错与语法错分开`。

## 验证

- `node tools/spike-package/build-portable.mjs`：打包并跑自检，新用例必须通过。
- 绿色包外再跑一次仓库测试基线，确认没碰坏其他东西。

## 不做项

- 不新建独立冒烟脚本。`self-check.mjs` 已经是「绿色包能不能用」的单一入口，
  并列两个入口只会让人各跑一半。
- 不检查文案的完整句子，只查关键片段。整句断言会让每次改措辞都要改自检，
  而自检的目的是「两类错误没有混成一句」，不是校对文案。
