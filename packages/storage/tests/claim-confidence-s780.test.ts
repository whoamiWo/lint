import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';

describe('结论置信度记录边界（S7.80）', () => {
  it.each([
    ['broken', 'NaN'],
    ['-0.1', '-0.1'],
    ['1.1', '1.1'],
  ])('非有限或越界置信度必须 DB_ERROR（%s）', async (value) => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-confidence-'));
    let reopened: SqliteStore | undefined;
    try {
      const filename = join(root, 'index.sqlite');
      const store = new SqliteStore({ filename });
      await store.upsertClaims('p', 'claims', [{
        claimKey: 'k', pageKey: 'p', blockKey: 'claims', text: 't', sourcePath: 'a.md',
        startLine: 1, endLine: 1, provider: 'local', sourceHash: 'h', confidence: 0.8,
        createdAt: '1', subject: 's', predicate: 'p', object: 'o',
      }], { replace: true });
      store.close();
      const db = new DatabaseSync(filename);
      db.prepare('UPDATE claims SET confidence = ? WHERE claim_key = ?').run(value, 'k');
      db.close();

      reopened = new SqliteStore({ filename });
      await expect(reopened.listClaims('p')).rejects.toMatchObject({ code: 'DB_ERROR' });
    } finally {
      reopened?.close();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
