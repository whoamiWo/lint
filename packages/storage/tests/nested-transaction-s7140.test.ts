import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store';

describe('独立原子写入不借用恢复事务（S7.169）', () => {
  it('外层事务回滚不删除独立请求已完成的页面和 FTS 写入', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    let releaseRepair!: () => void;
    let repairStarted!: () => void;
    const mayFinish = new Promise<void>((resolve) => { releaseRepair = resolve; });
    const started = new Promise<void>((resolve) => { repairStarted = resolve; });
    const repair = store.transaction(async () => {
      await store.indexPageText('old', 'old.md', 'old');
      repairStarted();
      await mayFinish;
      throw new Error('repair failed');
    });
    await started;
    await new Promise((resolve) => setImmediate(resolve));
    const write = store.transaction(async () => {
      await store.upsertPage({ pageKey: 'new', path: 'new.md', contentHash: 'h', updatedAt: '1' });
      await store.indexPageText('new', 'new.md', 'new');
    });
    await new Promise((resolve) => setImmediate(resolve));
    // 独立写入排队等待外层事务结束，不能反过来阻塞外层收尾。
    releaseRepair();
    await expect(repair).rejects.toThrow('repair failed');
    await write;
    expect(await store.getPage('new')).toMatchObject({ pageKey: 'new' });
    expect((await store.searchPages('new')).map((page) => page.pageKey)).toEqual(['new']);
    await store.close();
  });
  it('外层回滚不会吞掉事务外已经报告成功的普通写入', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    let releaseRepair!: () => void;
    let repairStarted!: () => void;
    const mayFinish = new Promise<void>((resolve) => { releaseRepair = resolve; });
    const started = new Promise<void>((resolve) => { repairStarted = resolve; });
    const repair = store.transaction(async () => {
      await store.indexPageText('old', 'old.md', 'old');
      repairStarted();
      await mayFinish;
      throw new Error('repair failed');
    });
    await started;
    let writeFinished = false;
    const write = store.upsertPage({ pageKey: 'new', path: 'new.md', contentHash: 'h', updatedAt: '1' })
      .then(() => { writeFinished = true; });
    await new Promise((resolve) => setImmediate(resolve));
    expect(writeFinished).toBe(false);
    releaseRepair();
    await expect(repair).rejects.toThrow('repair failed');
    await write;
    expect(await store.getPage('new')).toMatchObject({ pageKey: 'new' });
    await store.close();
  });
});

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
