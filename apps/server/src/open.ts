import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Workspace } from './workspace.js';

const execFileAsync = promisify(execFile);

export type OpenTarget = 'wiki' | 'sources' | 'page';

export type OpenResult = { ok: true; path: string } | { ok: false; reason: string };

export interface OpenCommand {
  command: string;
  args: string[];
}

/**
 * 白名单打开：只接受已知 target，由服务端自行解析路径。
 * 不接受任意路径或命令字符串，避免本地服务被用作命令执行入口。
 */
export function resolveOpenTarget(workspace: Workspace, target: OpenTarget, pageKey?: string, platform = process.platform): OpenResult {
  let path: string;
  if (target === 'wiki') {
    path = workspace.wikiDir;
  } else if (target === 'sources') {
    path = workspace.sourcesDir;
  } else if (target === 'page') {
    if (!pageKey || pageKey.trim().length === 0) return { ok: false, reason: '缺少页面标识。' };
    if (pageKey.includes('..') || pageKey.startsWith('/') || pageKey.startsWith('\\')) {
      return { ok: false, reason: '页面标识不合法。' };
    }
    path = resolve(workspace.wikiDir, `${pageKey}.md`);
  } else {
    return { ok: false, reason: '不支持的目标类型。' };
  }

  if (!path.startsWith(workspace.root)) return { ok: false, reason: '目标不在工作区内。' };
  if (!existsSync(path)) return { ok: false, reason: '目标不存在，请先生成内容。' };
  return { ok: true, path: platform === 'win32' ? path : path };
}

export function openCommandFor(path: string, platform = process.platform): OpenCommand {
  if (platform === 'win32') return { command: 'cmd.exe', args: ['/c', 'start', '', path] };
  if (platform === 'darwin') return { command: 'open', args: [path] };
  return { command: 'xdg-open', args: [path] };
}

export async function openExternally(path: string, platform = process.platform): Promise<void> {
  const { command, args } = openCommandFor(path, platform);
  await execFileAsync(command, args);
}
