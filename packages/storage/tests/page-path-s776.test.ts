import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';

describe('页面路径记录（S7.76）', () => {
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
    await rm(root, { recursive: true, force: true });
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
