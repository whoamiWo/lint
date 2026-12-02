import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, type ServerInstance } from '../src/index';
import { SqliteStore } from '@lintwiki/storage/store';

describe('S7.42 接口加固', () => {
  const servers: ServerInstance[] = [];
  const stores: SqliteStore[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
    await Promise.all(stores.splice(0).map((store) => store.close()));
    await Promise.all(
      directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
    );
  });

  async function boot(initialized = true) {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s742-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    if (initialized) {
      await writeFile(
        join(root, '.lintwiki', 'config.json'),
        JSON.stringify({ sources: 'sources', wiki: 'wiki' }),
      );
    }
    const instance = await startServer({ port: 0, token: 'secret', workspace: root });
    servers.push(instance);
    return { root, instance };
  }

  const auth = { authorization: 'Bearer secret', 'content-type': 'application/json' } as const;

  it('recover 的 runId 不能穿越出 recovery 目录', async () => {
    // 回归：decodeURIComponent 后的 runId 直接 join 进 journal 文件名，
    // '..%2F..%2F..%2Fconfig' 能读写 .lintwiki/recovery 之外的任意 *.json。
    const { instance } = await boot();
    const response = await fetch(`${instance.url}/api/recovery/..%2F..%2F..%2Fconfig/recover`, {
      method: 'POST',
      headers: auth,
      body: '{}',
    });
    const body = (await response.json()) as { code?: string };
    expect(response.status).not.toBe(500);
    expect(body.code).toBe('CONFIG_INVALID');
  });

  it('畸形百分号编码的 pageKey 返回 400，不是 500', async () => {
    const { instance } = await boot();
    const response = await fetch(`${instance.url}/api/pages/%E0`, { headers: auth });
    const body = (await response.json()) as { code?: string };
    expect(response.status).toBe(400);
    expect(body.code).toBe('CONFIG_INVALID');
  });

  it('无法安全恢复时不动临时文件（避免误删另一实例进行中的写入）', async () => {
    const { root, instance } = await boot();
    const tempFile = join(root, 'wiki', '.lintwiki-tmp-inflight.md');
    await writeFile(tempFile, '另一个实例正在写入的暂存内容\n');
    const response = await fetch(`${instance.url}/api/recovery/not-exist/recover`, {
      method: 'POST',
      headers: auth,
      body: '{}',
    });
    expect(response.status).toBe(409);
    // 临时文件必须还在：只有确认要执行恢复时才允许清理。
    const { existsSync } = await import('node:fs');
    expect(existsSync(tempFile)).toBe(true);
  });

  it('plan_json 损坏时返回 DB_ERROR（可操作提示），不是 500 INTERNAL', async () => {
    const { root, instance } = await boot();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    stores.push(store);
    await store.savePlan({
      id: 'broken-plan',
      createdAt: '2026-01-01T00:00:00.000Z',
      inputsHash: 'h',
      status: 'planned',
      json: '{半截',
    });
    const response = await fetch(`${instance.url}/api/plans/broken-plan`, { headers: auth });
    const body = (await response.json()) as { code?: string; hint?: string };
    expect(body.code).toBe('DB_ERROR');
  });

  it('sources 位置已存在同名文件时，init 返回可读配置错误而非 500', async () => {
    const { root, instance } = await boot(false);
    await writeFile(join(root, 'blocked-sources'), '一个同名文件\n');
    const response = await fetch(`${instance.url}/api/workspace/init`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ sources: 'blocked-sources', wiki: 'wiki' }),
    });
    const body = (await response.json()) as { code?: string };
    expect(response.status).toBe(400);
    expect(body.code).toBe('CONFIG_INVALID');
  });
});
