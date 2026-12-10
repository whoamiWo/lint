import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';

describe('持久化路径记录（S7.76/S7.118）', () => {
  it('损坏索引不能返回越界 claim 来源路径', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await store.upsertClaims('p', 'claims', [{
      claimKey: 'c', pageKey: 'p', blockKey: 'claims', text: 't', sourcePath: '../outside.md',
      startLine: 1, endLine: 1, provider: 'x', sourceHash: 'h', confidence: null, createdAt: '1',
      subject: 's', predicate: 'p', object: 'o',
    }], { replace: true });
    await expect(store.listAllClaims()).rejects.toMatchObject({ code: 'DB_ERROR' });
    store.close();
  });

  it('损坏索引不能返回越出 Wiki 根目录的页面路径', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-page-path-'));
    const filename = join(root, 'index.sqlite');
    const store = new SqliteStore({ filename });
    await store.upsertPage({ pageKey: 'p', path: 'p.md', contentHash: 'h', updatedAt: 'now' });
    store.close();
    const db = new DatabaseSync(filename);
    db.prepare('UPDATE pages SET path = ? WHERE page_key = ?').run('../outside.md', 'p');
    db.close();

    const reopened = new SqliteStore({ filename });
    await expect(reopened.getPage('p')).rejects.toMatchObject({ code: 'DB_ERROR' });
    reopened.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it('损坏索引不能返回非法来源大小', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-source-number-'));
    try {
      const filename = join(root, 'index.sqlite');
      const store = new SqliteStore({ filename });
      await store.upsertSource({ path: 'a.md', contentHash: 'h', size: 1, mtimeMs: 1, title: null, pageKey: null });
      await store.close();
      const db = new DatabaseSync(filename);
      db.exec('UPDATE sources SET size = -1');
      db.close();
      const reopened = new SqliteStore({ filename });
      await expect(reopened.listSources()).rejects.toMatchObject({ code: 'DB_ERROR' });
      await reopened.close();
    } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });

  it('损坏索引不能返回非法 provenance token', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await store.upsertPage({ pageKey: 'p', path: 'p.md', contentHash: 'h', updatedAt: 'now' });
    await store.upsertBlock({ pageKey: 'p', blockKey: 'summary', contentHash: 'h' });
    await store.upsertProvenance({ pageKey: 'p', blockKey: 'summary', provider: 'x', model: null,
      promptVersion: '1', inputHash: 'h', inputTokens: -1, outputTokens: 0,
      estimatedCostUsd: 0, generatedAt: 'now' });
    await expect(store.listProvenance('p')).rejects.toMatchObject({ code: 'DB_ERROR' });
    await store.close();
  });

  it('搜索结果同样拒绝损坏索引中的越界路径', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await store.upsertPage({ pageKey: 'p', path: '../outside.md', contentHash: 'h', updatedAt: 'now' });
    await store.indexPageText('p', '../outside.md', 'searchable');
    await expect(store.searchPages('searchable')).rejects.toMatchObject({ code: 'DB_ERROR' });
    await store.close();
  });

  it('绝对路径和反斜杠穿越同样被拒绝', async () => {
    for (const path of ['/outside.md', '..\\outside.md']) {
      const store = new SqliteStore({ filename: ':memory:' });
      await store.upsertPage({ pageKey: 'p', path, contentHash: 'h', updatedAt: 'now' });
      await expect(store.listPages()).rejects.toMatchObject({ code: 'DB_ERROR' });
      store.close();
    }
  });
});
