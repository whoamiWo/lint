# 打包 Spike（S2）

目标：验证「普通用户双击可用」在 Windows x64 上是否成立（纲领 B / ADR-005）。

## 路线

| 路线 | 方式 | 依赖 |
|---|---|---|
| A（已采用） | `esbuild` 打成单文件 ESM → 随包携带 `node.exe` → `LintWiki.cmd` 启动 | 无外网（node.exe 来自本机） |
| B | `@yao-pkg/pkg` 生成单 exe | 需下载预编译 base binary |
| C | Node SEA（`--experimental-sea-config` + `postject` 注入） | 需安装 postject |

## 判定标准

在干净目录（不 preinstall 任何依赖）执行 `LintWiki.cmd --version` 与一次 `preview`，要求：

1. 进程能启动，不依赖仓库 `node_modules`；
2. `node:sqlite` 可用（建库、写入、读回）；
3. 能读取工作区 Markdown 并输出预览；
4. 无终端配置步骤。

## 实测结果

见本目录 `RESULT.md`。当前在仓库根目录运行 `node tools/spike-package/build-portable.mjs` 生成绿色包并执行自检；该脚本不会重写 `RESULT.md`，其中记录的是 S2 当时的实测结果。
