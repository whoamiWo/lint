import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRealPathWithin, isWithinPath } from '@lintwiki/core/fs/path-guard';
import { LintWikiError } from '@lintwiki/core';
import { promisify } from 'node:util';
import type { Workspace } from './workspace.js';

const execFileAsync = promisify(execFile);

export type OpenTarget = 'wiki' | 'sources' | 'page' | 'source';

export type OpenResult = { ok: true; path: string } | { ok: false; reason: string };

export interface OpenCommand {
  command: string;
  args: string[];
}

const CONTROL_CHARS = /[\u0000-\u001f]/;

/**
 * 白名单打开：只接受已知 target，由服务端自行解析路径。
 * 不接受任意路径或命令字符串，避免本地服务被用作命令执行入口。
 */
export function resolveOpenTarget(
  workspace: Workspace,
  target: OpenTarget,
  pageKey?: string,
  sourcePath?: string,
): OpenResult {
  let path: string;
  if (target === 'wiki') {
    path = workspace.wikiDir;
  } else if (target === 'sources') {
    path = workspace.sourcesDir;
  } else if (target === 'source') {
    // 打开某一条来源文件本身：由服务端限定在 sourcesDir 内，拒绝绝对路径、盘符与 .. 穿越。
    if (!sourcePath || sourcePath.trim().length === 0) return { ok: false, reason: '缺少来源文件路径。' };
    if (CONTROL_CHARS.test(sourcePath) || sourcePath.includes('..') || sourcePath.includes('\\') ||
        sourcePath.startsWith('/') || /^[A-Za-z]:/.test(sourcePath)) {
      return { ok: false, reason: '来源路径不合法。' };
    }
    path = resolve(workspace.sourcesDir, sourcePath);
  } else if (target === 'page') {
    if (!pageKey || pageKey.trim().length === 0) return { ok: false, reason: '缺少页面标识。' };
    if (CONTROL_CHARS.test(pageKey)) return { ok: false, reason: '页面标识不合法。' };
    if (pageKey.includes('..') || pageKey.includes('\\') || pageKey.startsWith('/')) {
      return { ok: false, reason: '页面标识不合法。' };
    }
    path = resolve(workspace.wikiDir, `${pageKey}.md`);
  } else {
    return { ok: false, reason: '不支持的目标类型。' };
  }

  if (!isWithinPath(workspace.root, path)) return { ok: false, reason: '目标不在工作区内。' };
  if (!existsSync(path)) return { ok: false, reason: '目标不存在，请先生成内容。' };
  if (!isRealPathWithin(workspace.root, path)) return { ok: false, reason: '目标不在工作区内。' };
  return { ok: true, path };
}

/** 行号仅用于拼进编辑器的 argv 参数（或回退提示），绝不拼进 shell 字符串。 */
export function normalizeOpenLine(line: unknown): number | undefined {
  if (typeof line !== 'number' || !Number.isInteger(line) || line < 1 || line > 1_000_000) return undefined;
  return line;
}

/**
 * 按平台选择打开方式。
 *
 * Windows 不用 `cmd.exe /c start`：cmd 会二次解析命令字符串，
 * 路径里的 `&`、`|`、`%` 会被当成命令分隔符或变量展开（既能执行任意命令，
 * 也会让含这些字符的合法文件名打不开）。explorer.exe 由 CreateProcess 直接启动，
 * 不经过 shell，因此原样传递即可。
 */
export function openCommandFor(path: string, platform = process.platform): OpenCommand {
  if (platform === 'win32') return { command: 'explorer.exe', args: [path] };
  if (platform === 'darwin') return { command: 'open', args: [path] };
  return { command: 'xdg-open', args: [path] };
}

export type ExecFn = (command: string, args: readonly string[]) => Promise<void>;

/**
 * 常用编辑器（VS Code / Cursor / VSCodium）支持 `--goto file:line` 定位到行。
 * 找不到这类命令或用户未配置时回退 openExternally（系统默认程序打开该文件），
 * 由界面同时给出 `来源路径:行号` 方便手动跳转。
 * 自定义 editorCommand 只允许已知可执行名（不含空格/路径分隔符/引号），通过 execFile 传数组参数，不经 shell。
 */
const EDITOR_GOTO: Record<string, (file: string, line?: number) => string[]> = {
  code: (file, line) => (line ? ['--goto', `${file}:${line}`] : [file]),
  'code-insiders': (file, line) => (line ? ['--goto', `${file}:${line}`] : [file]),
  cursor: (file, line) => (line ? ['--goto', `${file}:${line}`] : [file]),
  codium: (file, line) => (line ? ['--goto', `${file}:${line}`] : [file]),
};

export function editorGotoCommand(
  editorCommand: string | undefined,
  path: string,
  line?: number,
): OpenCommand | null {
  if (!editorCommand) return null;
  const trimmed = editorCommand.trim();
  if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(trimmed)) return null;
  const builder = EDITOR_GOTO[trimmed.toLowerCase()];
  if (!builder) return null;
  return { command: trimmed, args: builder(path, line) };
}

export async function openAtLine(
  path: string,
  line: number | undefined,
  options: OpenExternallyOptions & { editorCommand?: string } = {},
): Promise<{ mode: 'line' | 'file'; line?: number }> {
  const goto = editorGotoCommand(options.editorCommand, path, line);
  if (goto) {
    const exec: ExecFn = options.exec ?? ((cmd, cmdArgs) => execFileAsync(cmd, [...cmdArgs]).then(() => undefined));
    try {
      await exec(goto.command, goto.args);
      return { mode: line ? 'line' : 'file', ...(line ? { line } : {}) };
    } catch {
      // 编辑器 CLI 不在 PATH 时静默回退到系统默认打开器，不让用户卡在报错里。
    }
  }
  await openExternally(path, options);
  return { mode: 'file' };
}

export interface OpenExternallyOptions {
  platform?: NodeJS.Platform;
  exec?: ExecFn;
}

function isExitCodeOne(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 1;
}

/**
 * 打开失败的统一出口：让「打不开资源管理器」与「读写文件失败」区分开，
 * 并把路径带出去，用户能自己手动打开。
 */
export function openFailed(error: unknown, path: string): LintWikiError {
  return new LintWikiError('OPEN_FAILED', { cause: error, details: { path } });
}

/**
 * explorer.exe 即使成功也返回退出码 1，因此 Windows 上把 1 视为成功。
 * 其他失败（如 PATH 里没有 explorer.exe、被安全策略拦截）回退到 PowerShell。
 *
 * PowerShell -Command 之后的 argv 会被用空格拼成一段脚本文本再解析，
 * 所以路径必须：
 *   1) 与命令写进同一个 argv 元素；
 *   2) 用单引号包裹，并把路径里的 ' 转义为 ''。
 * 否则含空格的路径被拆成两个 token（回退必失败），
 * 含 ' 或 ; 的路径会闭合字符串甚至注入命令——这正是当初弃用 cmd.exe 的原因。
 */
function powershellInvoke(path: string): string {
  return `Invoke-Item -LiteralPath '${path.replaceAll("'", "''")}'`;
}

/**
 * PowerShell 的完整路径：绿色包用户双击运行时 PATH 可能不含 System32，
 * 直接用绝对路径更稳；windir 缺失时退回系统默认位置。
 */
export function powershellExecutable(windir = process.env.windir ?? process.env.SystemRoot): string {
  const base = windir && windir.trim().length > 0 ? windir : 'C:\\Windows';
  return `${base.replace(/[\\/]+$/, '')}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

/**
 * explorer.exe 在以下情形会返回非 1 退出码、甚至空退码但窗口没开出来：
 * 把文件夹扩展关联改给第三方工具、安全软件拦截 explorer 直起等。
 * 因此除 code===1 外，一律继续走 Shell.Application COM（Open 走资源管理器默认关联）再试一次，
 * 都失败才报 OPEN_FAILED。
 */
export function shellOpenScript(path: string): string {
  return `(New-Object -ComObject Shell.Application).Open('${path.replaceAll("'", "''")}')`;
}

export async function openExternally(path: string, options: OpenExternallyOptions = {}): Promise<void> {
  const platform = options.platform ?? process.platform;
  const { command, args } = openCommandFor(path, platform);
  const exec: ExecFn = options.exec ?? ((cmd, cmdArgs) => execFileAsync(cmd, [...cmdArgs]).then(() => undefined));
  try {
    await exec(command, args);
  } catch (error) {
    if (platform === 'win32' && isExitCodeOne(error)) return;
    if (platform === 'win32') {
      const shellError: unknown = error;
      try {
        await exec(powershellExecutable(), ['-NoProfile', '-Command', powershellInvoke(path)]);
        return;
      } catch {
        // 再试 Shell.Application.Open（对扩展名/文件夹关联被第三方接管的机器更可靠）。
      }
      try {
        await exec(powershellExecutable(), ['-NoProfile', '-STA', '-Command', shellOpenScript(path)]);
        return;
      } catch {
        // 全部回退都失败时保留 explorer.exe 原始错误，方便诊断环境问题。
        throw shellError;
      }
    }
    throw error;
  }
}
