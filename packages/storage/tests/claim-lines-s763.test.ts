import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';
describe('结论来源行号（S7.63）', () => {
  it('损坏行号不能显示为第 0 行', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw63-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.upsertClaims('p', 'claims', [{ claimKey: 'k', pageKey: 'p', blockKey: 'claims', text: 't', sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'x', sourceHash: 'h', confidence: null, createdAt: '1', subject: 's', predicate: 'p', object: 'o' }]);
    const db = new DatabaseSync(file); db.exec('UPDATE claims SET start_line=0, end_line=-2'); db.close();
    await expect(store.listAllClaims()).rejects.toMatchObject({ code: 'DB_ERROR' }); store.close();
  });
});
