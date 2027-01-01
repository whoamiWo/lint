import { join, resolve } from 'node:path';
import { APP_VERSION, ERROR_HINTS, LintWikiError } from '@lintwiki/core';
import { SqliteStore } from '@lintwiki/storage';
import { COMMAND_SPECS, parseArgs } from './args.js';
import { runApplyCommand, runIssuesCommand } from './commands/apply.js';
import { runExtractCommand } from './commands/extract.js';
import { runDoctorCommand } from './commands/doctor.js';
import { runClaimsCommand, runConflictsCommand } from './commands/claims.js';
import { runSearchCommand } from './commands/search.js';
import { runServeCommand } from './commands/serve.js';
import { runPreviewCommand } from './commands/preview.js';
import { runScanCommand } from './commands/scan.js';
import { loadConfigFromWorkspace } from './commands/scan.js';

export interface CliIO {
  out: (text: string) => void;
  err: (text: string) => void;
}

/** 与 /health、/api/status 共用同一份版本号。 */
export const CLI_VERSION = APP_VERSION;

const HELP = `LintWiki - 本地优先的 Markdown Wiki 编译器

用法：lintwiki <命令> [--root <工作区>]

命令：
  scan             扫描 Markdown 来源并更新索引（只读，不写 Wiki）
  preview [--json] 预览本次将变更的页面、区块与成本（只读，不写 Wiki）
  apply [--plan <id>] 应用已确认的预览
  issues [--json]    查看 Lint 问题
  extract --source <路径> [--json] [--allow-remote] [--persist]
                   抽取候选结论；--persist 写入候选索引（不写 Wiki）
  serve [--port <端口>] [--no-open] [--self-check]
                   启动本地界面与服务或执行自检
  doctor [--run <id>] [--recover|--mark-completed] [--json]
                   检查或安全收口 recovery journal
  claims list [--json]
  claims accept|reject --key <claimKey>
                   管理候选结论裁决
  conflicts list|resolve --conflict <key> --winner <claimKey>
                   裁决互相矛盾的候选结论
  search <query> [--json]
                   搜索已编译的 Wiki 页面
  --help           显示帮助
  --version        显示版本

所有选项都支持 --flag <值> 与 --flag=<值> 两种写法；未知选项会直接报错。
--root 缺省为当前目录；该目录应包含 .lintwiki/config.json。
`;

const COMMAND_USAGE: Record<string, string> = {
  scan: 'lintwiki scan [--root <工作区>]\n\n扫描 Markdown 来源并更新索引（只读，不写 Wiki）。',
  preview: 'lintwiki preview [--root <工作区>] [--json]\n\n预览本次将变更的页面、区块与成本（只读，不写 Wiki）。',
  apply: 'lintwiki apply [--root <工作区>] [--plan <id>] [--json]\n\n应用已确认的预览；不带 --plan 时使用最近一次预览。',
  issues: 'lintwiki issues [--root <工作区>] [--json]\n\n查看当前 Lint 问题。',
  extract: 'lintwiki extract --source <路径> [--root <工作区>] [--json] [--allow-remote] [--persist]\n\n抽取候选结论；--persist 写入候选索引（不写 Wiki）；--allow-remote 显式允许远端模型。',
  serve: 'lintwiki serve [--root <工作区>] [--port <端口>] [--web-root <目录>] [--no-open] [--self-check]\n\n启动本地界面与服务，或执行自检。',
  doctor: 'lintwiki doctor [--root <工作区>] [--run <id>] [--recover|--mark-completed] [--json]\n\n检查或安全收口 recovery journal。',
  claims: 'lintwiki claims list [--json]\nlintwiki claims accept|reject --key <claimKey> [--note <备注>]\n\n查看或管理候选结论裁决。',
  conflicts: 'lintwiki conflicts list\nlintwiki conflicts resolve --conflict <key> --winner <claimKey> [--note <备注>]\n\n查看或裁决互相矛盾的候选结论。',
  search: 'lintwiki search <query> [--root <工作区>] [--json]\n\n搜索已编译的 Wiki 页面。',
};

export function commandHelp(command: string): string {
  const usage = COMMAND_USAGE[command];
  if (usage === undefined) return HELP;
  return `LintWiki - ${command} 帮助\n\n用法：${usage}\n\n通用选项：--help / -h 显示帮助，--version 显示版本。\n`;
}

/**
 * 把错误渲染成面向用户的文字。
 *
 * serve 与其余命令共用一份：双击启动的普通用户拿到的提示，
 * 不会因为走的是不同分支就少一行。
 * 配置路径从 details 取：它来自本机文件系统，是给本机用户看的。
 */
export function formatError(error: unknown): string {
  if (!(error instanceof LintWikiError)) {
    return `${error instanceof Error ? error.message : '未知错误'}\n`;
  }
  // error.message 已由构造器附带 detailMessage，无需重复拼接。
  const lines = [error.message, `提示：${ERROR_HINTS[error.code]}`];
  const configPath = error.details?.['configPath'];
  if (typeof configPath === 'string' && configPath.length > 0) {
    lines.push(`配置文件：${configPath}`);
  }
  return `${lines.join('\n')}\n`;
}

/** 同步命令：帮助与版本。 */
export function run(argv: readonly string[], io: CliIO): number {
  const [command] = argv;
  if (!command || command === '--help' || command === '-h') {
    io.out(HELP);
    return 0;
  }
  if (command === '--version' || command === '-v') {
    io.out(`${CLI_VERSION}\n`);
    return 0;
  }
  io.err(`未知命令：${command}\n请使用 lintwiki --help 查看可用命令。\n`);
  return 2;
}

/** 异步命令入口：需要真实 I/O，暴露以便测试注入 cwd。 */
export async function runAsync(argv: readonly string[], io: CliIO, cwd = process.cwd()): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) return run(argv, io);
  const spec = COMMAND_SPECS[command];
  if (spec === undefined) return run(argv, io);
  if (rest.includes('--help') || rest.includes('-h')) {
    io.out(commandHelp(command));
    return 0;
  }

  const parsed = parseArgs(rest, spec);
  if (!parsed.ok) {
    io.err(`${parsed.message}\n请使用 lintwiki --help 查看可用命令与选项。\n`);
    return 2;
  }
  const { positionals, values, booleans } = parsed.args;
  const rootValue = values.get('--root');
  const workspace = rootValue === undefined ? cwd : resolve(cwd, rootValue);
  const json = booleans.has('--json');

  // claims / conflicts 的第一个位置参数是子命令；search 的位置参数是查询词；
  // 其余命令不接受位置参数——多写的东西不该被静默丢弃。
  const takesPositional = command === 'claims' || command === 'conflicts' || command === 'search';
  if (!takesPositional && positionals.length > 0) {
    io.err(`多余的参数：${positionals.join(' ')}\n请使用 lintwiki --help 查看可用命令与选项。\n`);
    return 2;
  }

  const reportError = (error: unknown): number => {
    io.err(formatError(error));
    return 2;
  };

  if (command === 'serve') {
    const portRaw = values.get('--port');
    let port: number | undefined;
    if (portRaw !== undefined) {
      const parsedPort = Number(portRaw);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        io.err(`端口必须是 1-65535 之间的整数：${portRaw}\n`);
        return 2;
      }
      port = parsedPort;
    }
    try {
      const webRoot = values.get('--web-root');
      return await runServeCommand({
        cwd: workspace,
        ...(port !== undefined ? { port } : {}),
        noOpen: booleans.has('--no-open'),
        selfCheck: booleans.has('--self-check'),
        ...(webRoot !== undefined ? { webRoot } : {}),
        out: io.out,
      });
    } catch (error) {
      return reportError(error);
    }
  }

  if (command === 'doctor') {
    try {
      return await runDoctorCommand({
        cwd: workspace,
        runId: values.get('--run'),
        recover: booleans.has('--recover'),
        markCompleted: booleans.has('--mark-completed'),
        json,
        out: io.out,
      });
    } catch (error) {
      return reportError(error);
    }
  }

  if (command === 'search') {
    try {
      return await runSearchCommand({ cwd: workspace, query: positionals.join(' '), json, out: io.out, err: io.err });
    } catch (error) {
      return reportError(error);
    }
  }

  if (command === 'conflicts') {
    const sub = positionals[0] ?? 'list';
    if (!['list', 'resolve'].includes(sub) || positionals.length > 1) {
      io.err(`未知的 conflicts 子命令或参数：${positionals.join(' ')}\n请使用 list 或 resolve。\n`);
      return 2;
    }
    const action = sub === 'resolve' ? 'resolve' : 'list';
    const conflictKey = values.get('--conflict');
    const winnerClaimKey = values.get('--winner');
    const note = values.get('--note');
    try {
      return await runConflictsCommand({
        cwd: workspace,
        action,
        ...(conflictKey !== undefined ? { conflictKey } : {}),
        ...(winnerClaimKey !== undefined ? { winnerClaimKey } : {}),
        ...(note !== undefined ? { note } : {}),
        json,
        out: io.out,
        err: io.err,
      });
    } catch (error) {
      return reportError(error);
    }
  }

  if (command === 'claims') {
    const sub = positionals[0] ?? 'list';
    if (!['list', 'accept', 'reject'].includes(sub) || positionals.length > 1) {
      io.err(`未知的 claims 子命令或参数：${positionals.join(' ')}\n请使用 list、accept 或 reject。\n`);
      return 2;
    }
    const action = sub === 'accept' || sub === 'reject' ? sub : 'list';
    const key = values.get('--key');
    const note = values.get('--note');
    try {
      return await runClaimsCommand({
        cwd: workspace,
        action,
        ...(key !== undefined ? { key } : {}),
        ...(note !== undefined ? { note } : {}),
        json,
        out: io.out,
        err: io.err,
      });
    } catch (error) {
      return reportError(error);
    }
  }

  let store: SqliteStore | undefined;
  try {
    // 创建 store 本身就可能因损坏 DB / 迁移失败抛错，必须在错误边界内。
    store = new SqliteStore({ filename: join(workspace, '.lintwiki', 'index.sqlite') });
    if (command === 'scan') {
      return await runScanCommand({ cwd: workspace, store, out: io.out, loadConfig: loadConfigFromWorkspace });
    }
    if (command === 'preview') {
      return await runPreviewCommand({
        cwd: workspace,
        store,
        json,
        out: io.out,
        loadConfig: loadConfigFromWorkspace,
      });
    }
    if (command === 'issues') {
      return await runIssuesCommand({ store, json, out: io.out });
    }
    if (command === 'extract') {
      return await runExtractCommand({
        cwd: workspace,
        source: values.get('--source'),
        json,
        allowRemote: booleans.has('--allow-remote'),
        persist: booleans.has('--persist'),
        out: io.out,
        err: io.err,
        loadConfig: loadConfigFromWorkspace,
      });
    }
    return await runApplyCommand({
      cwd: workspace,
      store,
      planId: values.get('--plan'),
      json,
      out: io.out,
      loadConfig: loadConfigFromWorkspace,
    });
  } catch (error) {
    return reportError(error);
  } finally {
    if (store) await store.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href && process.env.LINTWIKI_MAIN_ENTRY !== '1') {
  // 保留直接执行 src/index.ts 的兼容路径；正式入口 main.ts 会在加载本文件前安装过滤。
  const { silenceKnownWarnings } = await import('@lintwiki/core/runtime/warnings');
  silenceKnownWarnings();
  const io: CliIO = {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  };
  runAsync(process.argv.slice(2), io).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 2;
    },
  );
}
