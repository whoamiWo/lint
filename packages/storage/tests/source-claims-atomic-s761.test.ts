import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';
const claim = (key: string) => ({ claimKey: key, pageKey: 'p', blockKey: 'claims', text: key, sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'x', sourceHash: 'h', confidence: null, createdAt: '1', subject: 's', predicate: 'p', object: key });
describe('来源结论原子替换（S7.61）', () => {
  it('来源替换中途失败不丢旧结论', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw61-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.replaceClaimsForSource('p', 'claims', 'a.md', [claim('old')]);
    const db = new DatabaseSync(file); db.exec("CREATE TRIGGER bad_source BEFORE INSERT ON claims WHEN NEW.claim_key='bad' BEGIN SELECT RAISE(ABORT,'bad'); END;"); db.close();
    await expect(store.replaceClaimsForSource('p', 'claims', 'a.md', [claim('good'), claim('bad')])).rejects.toThrow();
    expect((await store.listAllClaims()).map((item) => item.claimKey)).toEqual(['old']); store.close();
  });
});
