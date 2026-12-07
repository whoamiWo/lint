import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store';

describe('历史查询条数边界（S7.139）', () => {
  it('运行历史拒绝非法 limit，并返回契约错误', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(store.listRuns(limit)).rejects.toMatchObject({
        code: 'CONFIG_INVALID', details: { operation: 'listRuns', limit: String(limit) },
      });
    }
    await expect(store.listRuns(1)).resolves.toEqual([]);
    await store.close();
  });

  it('计划历史拒绝非法 limit，并返回契约错误', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(store.listPlans(limit)).rejects.toMatchObject({
        code: 'CONFIG_INVALID', details: { operation: 'listPlans', limit: String(limit) },
      });
    }
    await expect(store.listPlans(1)).resolves.toEqual([]);
    await store.close();
  });
});
