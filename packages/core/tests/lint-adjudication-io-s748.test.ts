import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { runLintSuite } from '../src/lint/run-suite';
import { SqliteStore } from '@lintwiki/storage/store';

describe('Lint 裁决历史边界（S7.48）', () => {
  let root = '';
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
  it('不可读的裁决日志不能把驳回/冲突状态静默重置', async () => {
    root = await mkdtemp(join(tmpdir(), 'lintwiki-s748-'));
    await mkdir(join(root, '.lintwiki', 'adjudications.jsonl'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await expect(runLintSuite({ config: parseConfig({ sources: 'sources', wiki: 'wiki' }), store, baseDir: root }))
        .rejects.toMatchObject({ code: 'DB_ERROR' });
    } finally { await store.close(); }
  });
});
