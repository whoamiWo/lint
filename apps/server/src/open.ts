import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRealPathWithin, isWithinPath } from '@lintwiki/core/fs/path-guard';
import { LintWikiError } from '@lintwiki/core';
import { promisify } from 'node:util';
import type { Workspace } from './workspace.js';

const execFileAsync = promisify(execFile);

export type OpenTarget = 'wiki' | 'sources' | 'page';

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
export function resolveOpenTarget(workspace: Workspace, target: OpenTarget, pageKey?: string): OpenResult {
  let path: string;
  if (target === 'wiki') {
    path = workspace.wikiDir;
  } else if (target === 'sources') {
    path = workspace.sourcesDir;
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

export async function openExternally(path: string, options: OpenExternallyOptions = {}): Promise<void> {
  const platform = options.platform ?? process.platform;
  const { command, args } = openCommandFor(path, platform);
  const exec: ExecFn = options.exec ?? ((cmd, cmdArgs) => execFileAsync(cmd, [...cmdArgs]).then(() => undefined));
  try {
    await exec(command, args);
  } catch (error) {
    if (platform === 'win32' && isExitCodeOne(error)) return;
    if (platform === 'win32') {
      try {
        await exec('powershell.exe', ['-NoProfile', '-Command', powershellInvoke(path)]);
        return;
      } catch {
        // 保留 explorer.exe 的原始错误：它更可能是用户环境下真正缺失的东西。
        throw error;
      }
    }
    throw error;
  }
}
