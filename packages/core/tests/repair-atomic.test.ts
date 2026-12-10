import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { repairIndex } from '../src/recovery/repair-index';
import type { StorePort } from '../src/ports/store';
import { SqliteStore } from '@lintwiki/storage/store';

const page = '# A\n\n<!-- wiki:auto:start key=summary -->\n旧摘要\n<!-- wiki:auto:end key=summary -->\n';

it('repairIndex 单页区块更新失败保留旧页面索引', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-repair-atomic-'));
  const base = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  try {
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    await repairIndex({ config, store: base, baseDir: root });
    await base.upsertPage({ pageKey: 'a', path: 'a.md', contentHash: 'old-page', updatedAt: 'old' });
    await base.upsertBlock({ pageKey: 'a', blockKey: 'summary', contentHash: 'old-block' });
    await writeFile(join(root, 'wiki', 'a.md'), page.replace('旧摘要', '新摘要'));
    const failing = new Proxy(base as unknown as StorePort, {
      get(target, property) {
        if (property === 'upsertBlock') return async () => { throw new Error('block failure'); };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    await expect(repairIndex({ config, store: failing, baseDir: root })).rejects.toThrow('block failure');
    expect((await base.getPage('a'))?.contentHash).toBe('old-page');
    expect((await base.listBlocks('a'))[0]?.contentHash).toBe('old-block');
  } finally {
    await base.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
