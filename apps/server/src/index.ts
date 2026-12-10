import { createServer, type Server } from 'node:http';
import { createRequestHandler } from './app.js';
import { openWorkspace } from './workspace.js';
import type { Workspace } from './workspace.js';

export interface StartServerOptions {
  port?: number;
  token: string;
  workspace?: string;
  /** 可选 Web 构建目录，用于同进程提供 UI。 */
  webRoot?: string;
}

export interface ServerInstance {
  address: '127.0.0.1';
  port: number;
  url: string;
  token: string;
  workspace?: Workspace;
  close: () => Promise<void>;
}

export async function startServer(options: StartServerOptions): Promise<ServerInstance> {
  if (!options.token.trim()) throw new Error('服务启动必须提供非空访问口令。');
  const host = '127.0.0.1' as const;
  const workspace = options.workspace ? await openWorkspace(options.workspace) : undefined;
  const server: Server = createServer(createRequestHandler({ token: options.token, workspace, ...(options.webRoot ? { webRoot: options.webRoot } : {}) }));

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port ?? 7420, host, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  } catch (error) {
    server.closeAllConnections();
    await workspace?.close();
    throw error;
  }

  const addressInfo = server.address();
  if (!addressInfo || typeof addressInfo === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await workspace?.close();
    throw new Error('无法读取本地服务监听地址。');
  }

  return {
    address: host,
    port: addressInfo.port,
    url: `http://${host}:${addressInfo.port}`,
    token: options.token,
    workspace,
    close: async () => {
      if (!server.listening) {
        await workspace?.close();
        return;
      }
      server.closeIdleConnections();
      // 给正在落盘的短请求一个收尾窗口，随后断开慢速/不完整请求。
      // 否则一个永不结束的 POST 会让 SIGINT 和 SQLite 清理永久等待。
      const forceClose = setTimeout(() => server.closeAllConnections(), 250);
      forceClose.unref();
      try {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      } finally {
        clearTimeout(forceClose);
        server.closeAllConnections();
        await workspace?.close();
      }
    },
  };
}
