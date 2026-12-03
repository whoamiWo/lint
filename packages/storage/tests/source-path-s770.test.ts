import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store';
describe('来源路径记录（S7.70）', () => {
  it('绝对路径来源拒绝进入页面映射', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await store.upsertSource({ path: '/outside.md', contentHash: 'h', size: 1, mtimeMs: 1, title: null, pageKey: 'x' });
    await expect(store.listSources()).rejects.toMatchObject({ code: 'DB_ERROR' }); store.close();
  });
});
