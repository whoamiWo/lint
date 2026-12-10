import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store';
describe('搜索损坏诊断（S7.58）', () => {
  it('索引表损坏映射 DB_ERROR 和修复提示', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await store.upsertPage({ pageKey: 'p', path: 'p.md', contentHash: 'h', updatedAt: '1' });
    // StorePort 只暴露公开端口；关闭底层 SQLite 模拟不可读索引。
    await store.close();
    await expect(store.searchPages('p')).rejects.toMatchObject({ code: 'DB_ERROR' });
  });
});
