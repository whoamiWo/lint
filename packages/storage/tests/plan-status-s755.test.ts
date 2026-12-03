import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';
describe('损坏计划状态（S7.55）', () => {
  it('非法状态不能伪装为 planned', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw55-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.savePlan({ id: 'p', createdAt: '1', inputsHash: 'h', json: '{}', status: 'planned' });
    const db = new DatabaseSync(file); db.exec("UPDATE plans SET status='bogus' WHERE id='p'"); db.close();
    await expect(store.getPlan('p')).rejects.toMatchObject({ code: 'DB_ERROR' }); store.close();
  });
});
