import { join, resolve } from 'node:path';
import { APP_VERSION, ERROR_HINTS, LintWikiError } from '@lintwiki/core';
import { silenceKnownWarnings } from '@lintwiki/core/runtime/warnings';
import { SqliteStore } from '@lintwiki/storage';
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

--root 缺省为当前目录；该目录应包含 .lintwiki/config.json。
写入相关命令将在后续版本提供。
`;

/** 解析 `--root <dir>` / `--root=<dir>`，不引入参数解析库。 */
export function parseRootArg(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') return argv[index + 1];
    if (arg?.startsWith('--root=')) {
      const value = arg.slice('--root='.length);
      return value.length > 0 ? value : undefined;
    }
  }
  return undefined;
}

/** 需要取值的标志：缺值时必须报错，不能静默回退到默认值。 */
const VALUED_FLAGS = ['--root', '--port', '--plan', '--run', '--source', '--key', '--note', '--conflict', '--winner', '--web-root'];

/**
 * 找出「声明了需要取值、却没给值」的标志。
 * 典型场景：`apply --root`——若无校验会写回当前目录，覆盖用户文件。
 */
export function findMissingFlagValue(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg || !arg.startsWith('--') || arg.includes('=')) continue;
    if (!VALUED_FLAGS.includes(arg)) continue;
    const value = argv[index + 1];
    if (value === undefined || value.length === 0 || value.startsWith('--')) return arg;
  }
  return undefined;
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
  const [command] = argv;
  if (
    command !== 'scan' &&
    command !== 'preview' &&
    command !== 'apply' &&
    command !== 'issues' &&
    command !== 'extract' &&
    command !== 'serve' &&
    command !== 'doctor' &&
    command !== 'claims' &&
    command !== 'conflicts' &&
    command !== 'search'
  ) {
    return run(argv, io);
  }

  const root = parseRootArg(argv);
  const workspace = root === undefined ? cwd : resolve(cwd, root);

  // 须在执行任何读/写前先拦住缺值的标志。
  const missing = findMissingFlagValue(argv);
  if (missing) {
    io.err(`${missing} 缺少取值。\n用法：lintwiki ${command} ${missing} <值>\n`);
    return 2;
  }

  if (command === 'serve') {
    const portIndex = argv.indexOf('--port');
    const portRaw = portIndex >= 0 ? argv[portIndex + 1] : undefined;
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
      return await runServeCommand({
        cwd: workspace,
        ...(port ? { port } : {}),
        noOpen: argv.includes('--no-open'),
        selfCheck: argv.includes('--self-check'),
        ...(() => {
          const index = argv.indexOf('--web-root');
          const value = index >= 0 ? argv[index + 1] : undefined;
          return value ? { webRoot: value } : {};
        })(),
        out: io.out,
      });
    } catch (error) {
      io.err(`${error instanceof Error ? error.message : '启动失败'}\n`);
      return 2;
    }
  }

  if (command === 'doctor') {
    const runIndex = argv.indexOf('--run');
    return runDoctorCommand({
      cwd: workspace,
      runId: runIndex >= 0 ? argv[runIndex + 1] : undefined,
      recover: argv.includes('--recover'),
      markCompleted: argv.includes('--mark-completed'),
      json: argv.includes('--json'),
      out: io.out,
    });
  }

  if (command === 'search') {
    const queryParts: string[] = [];
    for (let index = 1; index < argv.length; index += 1) {
      const arg = argv[index];
      if (arg === '--json') continue;
      if (arg === '--root') { index += 1; continue; }
      if (arg && !arg.startsWith('--')) queryParts.push(arg);
    }
    const query = queryParts.join(' ');
    return runSearchCommand({ cwd: workspace, query, json: argv.includes('--json'), out: io.out, err: io.err });
  }

  if (command === 'conflicts') {
    const sub = argv[1];
    const action = sub === 'resolve' ? 'resolve' : 'list';
    const conflictIndex = argv.indexOf('--conflict');
    const winnerIndex = argv.indexOf('--winner');
    return runConflictsCommand({
      cwd: workspace,
      action,
      ...(conflictIndex >= 0 ? { conflictKey: argv[conflictIndex + 1] } : {}),
      ...(winnerIndex >= 0 ? { winnerClaimKey: argv[winnerIndex + 1] } : {}),
      json: argv.includes('--json'),
      out: io.out,
      err: io.err,
    });
  }

  if (command === 'claims') {
    const sub = argv[1];
    const action = sub === 'accept' || sub === 'reject' ? sub : 'list';
    const keyIndex = argv.indexOf('--key');
    const noteIndex = argv.indexOf('--note');
    return runClaimsCommand({
      cwd: workspace,
      action,
      ...(keyIndex >= 0 ? { key: argv[keyIndex + 1] } : {}),
      ...(noteIndex >= 0 ? { note: argv[noteIndex + 1] } : {}),
      json: argv.includes('--json'),
      out: io.out,
      err: io.err,
    });
  }

  const store = new SqliteStore({ filename: join(workspace, '.lintwiki', 'index.sqlite') });
  try {
    if (command === 'scan') {
      return await runScanCommand({ cwd: workspace, store, out: io.out, loadConfig: loadConfigFromWorkspace });
    }
    if (command === 'preview') {
      return await runPreviewCommand({
        cwd: workspace,
        store,
        json: argv.includes('--json'),
        out: io.out,
        loadConfig: loadConfigFromWorkspace,
      });
    }
    if (command === 'issues') {
      return await runIssuesCommand({ store, json: argv.includes('--json'), out: io.out });
    }
    if (command === 'extract') {
      const sourceIndex = argv.indexOf('--source');
      return await runExtractCommand({
        cwd: workspace,
        source: sourceIndex >= 0 ? argv[sourceIndex + 1] : undefined,
        json: argv.includes('--json'),
        allowRemote: argv.includes('--allow-remote'),
        persist: argv.includes('--persist'),
        out: io.out,
        err: io.err,
        loadConfig: loadConfigFromWorkspace,
      });
    }
    const planIndex = argv.indexOf('--plan');
    const planId = planIndex >= 0 ? argv[planIndex + 1] : undefined;
    return await runApplyCommand({
      cwd: workspace,
      store,
      planId,
      json: argv.includes('--json'),
      out: io.out,
      loadConfig: loadConfigFromWorkspace,
    });
  } catch (error) {
    if (error instanceof LintWikiError) {
      io.err(`${error.message}\n提示：${ERROR_HINTS[error.code]}\n`);
      return 2;
    }
    io.err(`${error instanceof Error ? error.message : '未知错误'}\n`);
    return 2;
  } finally {
    await store.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href) {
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
