import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { silenceKnownWarnings } from '@lintwiki/core/runtime/warnings';
import { buildMatchQuery } from '@lintwiki/core/search/tokenize';
import { SqliteStore } from '../src/store';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/schema';

describe('旧索引升级（S7.47）', () => {
  it('升级到 FTS 时回填已有页面，中文立即可以搜索', async () => {
    silenceKnownWarnings();
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s747-fts-'));
    try {
      const filename = join(root, 'index.sqlite');
      const db = new DatabaseSync(filename);
      for (const migration of MIGRATIONS.filter((item) => item.version <= 5)) {
        for (const sql of migration.sql) db.exec(sql);
        db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(migration.version));
      }
      db.prepare('INSERT INTO pages(page_key, path, content_hash, updated_at) VALUES (?, ?, ?, ?)').run('topics/a', 'topics/a.md', 'hash', 'now');
      db.close();

      const store = new SqliteStore({ filename });
      try {
        expect(await store.getSchemaVersion()).toBe(SCHEMA_VERSION);
        expect((await store.searchPages(buildMatchQuery('topics')!, 10)).map((page) => page.pageKey)).toEqual(['topics/a']);
        expect((await store.searchPages(buildMatchQuery('知识')!, 10)).map((page) => page.pageKey)).toEqual([]);
        await store.indexPageText('topics/a', 'topics/a.md', '# 知识\n\n缓存');
        expect((await store.searchPages(buildMatchQuery('知识')!, 10)).map((page) => page.pageKey)).toEqual(['topics/a']);
      } finally { await store.close(); }
    } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });
});
