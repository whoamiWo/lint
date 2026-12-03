import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';
describe('运行记录枚举（S7.62）', () => {
  it('损坏 mode/status 不能默认为 scan/running', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw62-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.startRun({ id: 'r', mode: 'apply', startedAt: '1', finishedAt: null, status: 'running', summary: {} });
    const db = new DatabaseSync(file); db.exec("UPDATE runs SET mode='unknown', status='unknown' WHERE id='r'"); db.close();
    await expect(store.listRuns()).rejects.toMatchObject({ code: 'DB_ERROR' }); store.close();
  });
});
