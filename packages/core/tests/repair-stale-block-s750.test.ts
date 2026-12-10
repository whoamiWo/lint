import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { repairIndex } from '../src/recovery/repair-index';
import { SqliteStore } from '@lintwiki/storage/store';

describe('索引重建收敛（S7.50）', () => {
  it('页面区块被删除后清理旧区块、来源与 claims', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s750-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, 'wiki', 'a.md'), '# A\n\n<!-- wiki:auto:start key=summary -->\nS\n<!-- wiki:auto:end key=summary -->\n<!-- wiki:auto:start key=entries -->\n- old（来源：`a.md:1`）\n<!-- wiki:auto:end key=entries -->\n', 'utf8');
      const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
      await repairIndex({ config, store, baseDir: root });
      expect(await store.listClaims('a')).toHaveLength(1);
      await writeFile(join(root, 'wiki', 'a.md'), '# A\n', 'utf8');
      await repairIndex({ config, store, baseDir: root });
      expect(await store.listBlocks('a')).toEqual([]);
      expect(await store.listClaims('a')).toEqual([]);
      expect(await store.listProvenance('a')).toEqual([]);
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });
});
