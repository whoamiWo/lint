import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store';
describe('问题记录边界（S7.68）', () => {
  it('非法行号明确 DB_ERROR', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await store.upsertPage({ pageKey: 'a', path: 'a.md', contentHash: 'h', updatedAt: '1' });
    await store.syncIssues('a', [{ ruleId: 'LINK_BROKEN', severity: 'error', fingerprint: 'f', pageKey: 'a', blockKey: null, sourcePath: 'a.md', line: -1, message: 'x', hint: 'x', evidence: 'x' }], '1');
    await expect(store.listIssues({ pageKey: 'a' })).rejects.toMatchObject({ code: 'DB_ERROR' }); store.close();
  });
});
