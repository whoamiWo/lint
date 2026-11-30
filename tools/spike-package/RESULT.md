# S2 打包 Spike 实测结果

- 日期：2026-11-29
- 平台：Windows x64，Node v22.19.0
- 状态：**路线 A 通过；单 exe 路线尚未验证**

## 实测路线

使用 esbuild 把 CLI、core、storage、zod、remark 打成 `lintwiki.mjs`；将本机 Node runtime 复制为 `node.exe`；通过 `LintWiki.cmd` 启动。`.cmd` 启动器本身可双击，也支持终端调用。

产物目录：`dist-portable/`

| 文件 | 大小 | 说明 |
|---|---:|---|
| `node.exe` | 85,268,464 bytes（约 82 MiB） | 自带运行时 |
| `lintwiki.mjs` | 424,019 bytes（约 414 KiB） | esbuild 单文件 bundle |
| `LintWiki.cmd` | 51 bytes | Windows 启动器 |
| 总计 | 约 82 MiB | 尚未压缩 |

## 验收结果

1. `node tools/spike-package/build-portable.mjs`：成功，产物自检 `--version → 0.2.0`。
2. 在临时工作区（仅含 config、sources、wiki 空目录）使用打包运行时执行 `preview --json`：成功。
3. 打包程序能创建 `.lintwiki/index.sqlite` 并持久化计划快照（`node:sqlite` 可用）。
4. 预览能返回正确 pageKey、`local-deterministic` provider、0 成本和 inputsHash。
5. 输出未写入 Wiki；工作区没有安装 Node/pnpm/项目依赖。
6. PowerShell 调用 `LintWiki.cmd --version`：输出 `0.2.0`。
7. PowerShell 调用 `LintWiki.cmd preview --json`：成功返回 JSON 计划。

## 与目标的差距

这是**绿色免安装目录包**，不是单 exe。Node runtime 单独约 82 MiB；当前 `.cmd` 启动器已能启动本地 server、提供静态 UI 并自动打开浏览器。目录选择向导仍未实现，工作区通过同级 `LintWiki-Workspace/` 与配置文件管理。因此本 spike 已证明运行时、SQLite、bundle、preview 与 Web 服务兼容性，但单 exe 和首启目录选择仍不属于本 spike 范围。

## 未验证项

- `@yao-pkg/pkg` / Node SEA 单 exe 路线未验证：需要获取额外打包工具/base binary，当前 S2 先以无外网依赖的路线 A 完成可行性证明。
- 干净虚拟机测试尚未完成，当前测试使用本机 Node runtime 的副本。
- 静态 UI 资源已随 `web/` 目录交付；尚未内嵌进单 exe。

## 下一步建议

1. ~~S5 加入 `server` 子命令和 Vite 静态资源服务~~：已完成，`.cmd` 默认启动 server 并打开浏览器。
2. 首启目录选择向导尚未实现，当前固定使用包内 `LintWiki-Workspace/`。
3. S6 用干净 Windows 虚机验证不依赖本机 PATH、Node、pnpm、项目 node_modules。
4. 单 exe 的价值不足以抵消当前 82 MiB 绿色包风险时，P0 交付先采用 ZIP 绿色包；单 exe 作为后续优化，不阻塞 MVP。
