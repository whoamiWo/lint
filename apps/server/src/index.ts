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

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 7420, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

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
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await workspace?.close();
    },
  };
}
