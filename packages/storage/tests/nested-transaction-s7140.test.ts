import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store';

describe('存储写操作加入外层事务（S7.140）', () => {
  it('事务内更新页面和搜索索引可以一起提交', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await store.transaction(async () => {
      await store.upsertPage({ pageKey: 'p', path: 'p.md', contentHash: 'h', updatedAt: '1' });
      await store.indexPageText('p', 'p.md', 'searchable');
    });
    expect(await store.getPage('p')).toBeDefined();
    expect((await store.searchPages('searchable')).map((page) => page.pageKey)).toEqual(['p']);
    await store.close();
  });

  it('外层失败同时回滚页面与搜索索引', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await expect(store.transaction(async () => {
      await store.upsertPage({ pageKey: 'p', path: 'p.md', contentHash: 'h', updatedAt: '1' });
      await store.indexPageText('p', 'p.md', 'searchable');
      throw new Error('outer failure');
    })).rejects.toThrow('outer failure');
    expect(await store.getPage('p')).toBeUndefined();
    await expect(store.searchPages('searchable')).resolves.toEqual([]);
    await store.close();
  });
});
