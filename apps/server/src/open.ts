import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isWithinPath } from '@lintwiki/core/fs/path-guard';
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
 * explorer.exe 即使成功也返回退出码 1，因此 Windows 上把 1 视为成功。
 * 其他非零退出码仍然抛出，交给上层转成 IO_ERROR。
 */
export async function openExternally(path: string, options: OpenExternallyOptions = {}): Promise<void> {
  const platform = options.platform ?? process.platform;
  const { command, args } = openCommandFor(path, platform);
  const exec: ExecFn = options.exec ?? ((cmd, cmdArgs) => execFileAsync(cmd, [...cmdArgs]).then(() => undefined));
  try {
    await exec(command, args);
  } catch (error) {
    if (platform === 'win32' && isExitCodeOne(error)) return;
    throw error;
  }
}
