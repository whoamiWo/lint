import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repairIndex } from '@lintwiki/core/recovery/repair-index';
import { DEFAULT_CONFIG } from '@lintwiki/core/config/schema';
import { SqliteStore } from '@lintwiki/storage';

describe('来源追踪重建（S7.161）', () => {
  it('删除来源后同步清理它的 claims 与 provenance', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s7161-'));
    await mkdir(join(root, 'sources'));
    await mkdir(join(root, 'wiki'));
    await writeFile(join(root, 'sources', 'a.md'), '# A\n');
    await writeFile(join(root, 'sources', 'b.md'), '# B\n');
    await writeFile(join(root, 'wiki', 'p.md'), '# P\n');
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      for (const sourcePath of ['a.md', 'b.md']) {
        await store.upsertProvenance({
          pageKey: 'p', blockKey: 'claims', sourcePath,
          provider: 'test', model: null, promptVersion: 'v', inputHash: sourcePath,
          inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0, generatedAt: '2026-01-01T00:00:00Z',
        });
      }
      await rm(join(root, 'sources', 'a.md'));
      await repairIndex({ config: DEFAULT_CONFIG, store, baseDir: root });
      expect((await store.listProvenance('p')).map((row) => row.sourcePath)).toEqual(['b.md']);
    } finally {
      await store.close();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
