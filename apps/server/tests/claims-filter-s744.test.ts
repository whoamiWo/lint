import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, type ServerInstance } from '../src/index';
import { SqliteStore } from '@lintwiki/storage/store';

describe('S7.44 候选结论边界', () => {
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

  async function boot() {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s744-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
    const instance = await startServer({ port: 0, token: 'secret', workspace: root });
    servers.push(instance);
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    stores.push(store);
    await store.upsertClaims('topics/cache', 'claims', [{
      claimKey: 'candidate-1', pageKey: 'topics/cache', blockKey: 'claims', text: '候选结论。',
      sourcePath: 'a.md', startLine: 3, endLine: 3, provider: 'local-deterministic',
      sourceHash: 'h', confidence: null, createdAt: '2026-01-01T00:00:00.000Z',
      subject: '缓存', predicate: '实现', object: 'Redis',
    }]);
    await store.upsertClaims('topics/cache', 'entries', [{
      claimKey: 'entry-1', pageKey: 'topics/cache', blockKey: 'entries', text: '已应用条目。',
      sourcePath: 'a.md', startLine: 3, endLine: 3, provider: 'local-deterministic',
      sourceHash: 'h', confidence: null, createdAt: '2026-01-01T00:00:00.000Z',
      subject: '', predicate: '', object: '',
    }]);
    return { root, instance };
  }

  const auth = { authorization: 'Bearer secret', 'content-type': 'application/json' } as const;

  it('GET /api/claims 只返回候选（claims 区块），不混入页面条目', async () => {
    const { instance } = await boot();
    const response = await fetch(`${instance.url}/api/claims`, { headers: auth });
    // 契约：GET /api/claims 直接返回数组。
    const body = (await response.json()) as Array<{ claimKey: string }>;
    expect(body.map((claim) => claim.claimKey)).toEqual(['candidate-1']);
  });

  it('对 entries 行的 accept 请求被拒绝，不悄悄写裁决', async () => {
    const { root, instance } = await boot();
    const response = await fetch(`${instance.url}/api/claims/adjudicate`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ claimKey: 'entry-1', decision: 'accept' }),
    });
    const body = (await response.json()) as { code?: string };
    expect(response.status).toBe(404);
    expect(body.code).toBe('NOT_FOUND');
    // 没有事件落盘
    const decisions = await readFile(join(root, '.lintwiki', 'adjudications.jsonl'), 'utf8').catch(() => '');
    expect(decisions).toBe('');
  });
});
