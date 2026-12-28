import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { startServer } from '@lintwiki/server';
import { openWorkspace } from '@lintwiki/server/workspace';

const execFileAsync = promisify(execFile);

export interface ServeCommandOptions {
  cwd: string;
  port?: number;
  noOpen?: boolean;
  selfCheck?: boolean;
  /** 显式指定 Web 构建目录；绿色包在 bundle 同级 web/ 。 */
  webRoot?: string;
  out: (text: string) => void;
  openBrowser?: (url: string) => Promise<void>;
  /** 服务就绪回调，测试用于关闭实例；产品运行时不传。 */
  onReady?: (instance: { url: string; close: () => Promise<void> }) => void | Promise<void>;
  /** CLI 正式运行时启用；单元测试关闭。 */
  installSignalHandlers?: boolean;
}

/**
 * 浏览器打开的候选命令（按优先级排序）。
 *
 * Windows 首选 rundll32 url.dll,FileProtocolHandler：由系统直接按 UserChoice 解析默认浏览器，
 * 不经过 cmd.exe 二次解析（含 & 等特殊字符的带 token URL 不会被截断）；
 * 部分精简/被安全软件接管的机器上 rundll32 可能被拦，再依次回退 explorer.exe 和 cmd start。
 */
export function browserOpenAttempts(
  url: string,
  platform: NodeJS.Platform = process.platform,
): Array<{ command: string; args: string[] }> {
  if (platform === 'win32') {
    return [
      { command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] },
      { command: 'explorer.exe', args: [url] },
      { command: 'cmd.exe', args: ['/c', 'start', '', url] },
    ];
  }
  if (platform === 'darwin') return [{ command: 'open', args: [url] }];
  return [{ command: 'xdg-open', args: [url] }];
}

export async function openBrowser(url: string): Promise<void> {
  const attempts = browserOpenAttempts(url);
  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      await execFileAsync(attempt.command, attempt.args);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * 只做本地运行时自检，不启动长驻服务。
 * 检查工作区配置、SQLite 可读写和 Web 构建产物（若存在）。
 */
export async function runSelfCheck(options: Pick<ServeCommandOptions, 'cwd' | 'out' | 'webRoot'>): Promise<number> {
  const workspace = await openWorkspace(options.cwd);
  try {
    await workspace.store.listSources();
    await workspace.store.listIssues();
    const webRoot = options.webRoot ?? join(options.cwd, 'apps', 'web', 'dist');
    options.out(`工作区：${workspace.root}\n`);
    options.out('SQLite：正常\n');
    options.out(existsSync(webRoot) ? 'Web 资源：已找到\n' : 'Web 资源：未找到（仅 API 模式）\n');
    options.out('自检通过。\n');
    return 0;
  } finally {
    await workspace.close();
  }
}

/** 监听失败的可读说明：把 EADDRINUSE 转成用户能照做的事。 */
export function describeListenFailure(error: unknown, port: number): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === 'EADDRINUSE') {
    return (
      `端口 ${port} 已被占用，LintWiki 无法启动。\n` +
      '多半是已经开了一个 LintWiki 窗口：先找到它并关闭（或直接用它）。\n' +
      `如果是其他程序占用了这个端口，可以换一个端口启动：LintWiki.cmd --port ${port + 1}\n`
    );
  }
  if (code === 'EACCES') {
    return `没有权限监听端口 ${port}。请换一个大于 1024 的端口：LintWiki.cmd --port 7420\n`;
  }
  return undefined;
}

/** 启动本地服务；普通用户入口使用该命令。 */
export async function runServeCommand(options: ServeCommandOptions): Promise<number> {
  if (options.selfCheck) return runSelfCheck(options);

  const token = randomBytes(16).toString('hex');
  const webRoot = options.webRoot ?? join(options.cwd, 'apps', 'web', 'dist');
  const port = options.port ?? 7420;
  let instance;
  try {
    instance = await startServer({
      port,
      token,
      workspace: options.cwd,
      ...(existsSync(webRoot) ? { webRoot } : {}),
    });
  } catch (error) {
    // 端口冲突是双击场景最常见的失败；原文 EADDRINUSE 对普通用户没有意义。
    const hint = describeListenFailure(error, port);
    if (hint) {
      options.out(hint);
      return 2;
    }
    throw error;
  }

  const url = `${instance.url}/?token=${token}`;
  options.out(`LintWiki 已启动：${url}\n`);
  options.out(existsSync(webRoot) ? '界面与服务同进程提供。\n' : '未找到界面构建产物，仅提供 API。\n');
  options.out('关闭窗口或按 Ctrl+C 结束。\n');

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    options.out('正在安全停止 LintWiki…\n');
    await instance.close();
    options.out('LintWiki 已停止。\n');
  };

  const onSignal = () => {
    void shutdown().then(() => { process.exitCode = 0; });
  };
  if (options.installSignalHandlers !== false) {
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
  }

  await options.onReady?.({ url, close: shutdown });

  if (!options.noOpen) {
    try {
      await (options.openBrowser ?? openBrowser)(url);
      options.out('已打开默认浏览器。\n');
    } catch {
      options.out('无法自动打开浏览器，请复制上面的地址访问。\n');
    }
  }
  return 0;
}
