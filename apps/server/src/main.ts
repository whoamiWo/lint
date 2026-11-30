import { startServer } from './index.js';

/** 独立服务入口：bundle 时不包含此文件，避免与 CLI 入口守卫冲突。 */
async function main(): Promise<void> {
  const token = process.env.LINTWIKI_LOCAL_TOKEN;
  if (!token) {
    console.error('请设置 LINTWIKI_LOCAL_TOKEN 后启动本地服务。');
    process.exitCode = 2;
    return;
  }
  const port = Number(process.env.LINTWIKI_PORT ?? 7420);
  try {
    const instance = await startServer({
      port,
      token,
      ...(process.env.LINTWIKI_WORKSPACE ? { workspace: process.env.LINTWIKI_WORKSPACE } : {}),
    });
    console.log(`LintWiki 本地服务已启动：${instance.url}`);
  } catch (error) {
    console.error('无法启动 LintWiki 本地服务。');
    if (process.env.NODE_ENV !== 'production') console.error(error);
    process.exitCode = 2;
  }
}

void main();
