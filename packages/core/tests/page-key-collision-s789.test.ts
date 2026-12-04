import { describe, expect, it, vi, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { repairIndex } from '../src/recovery/repair-index';
import { assertUniquePageKeys } from '../src/mapping/wiki-files';
import { runLintSuite } from '../src/lint/run-suite';
import { buildPlan } from '../src/plan/build-plan';
import { SqliteStore } from '@lintwiki/storage/store';
import * as scanModule from '../src/markdown/scan';

describe('归一化 pageKey 冲突（S7.89）', () => {
  afterEach(() => vi.restoreAllMocks());
  it('辅助函数识别不同扩展名指向相同 pageKey', () => {
    expect(() => assertUniquePageKeys([{ path: 'a.md' }, { path: 'a.MD' }])).toThrow();
  });

  it('repairIndex 拒绝 a.md 与 a.MD 静默覆盖', async () => {
    vi.spyOn(scanModule, 'scanMarkdown').mockResolvedValueOnce([]).mockResolvedValueOnce([
      { path: 'a.md', contentHash: '1', size: 1, mtimeMs: 1 },
      { path: 'a.MD', contentHash: '2', size: 1, mtimeMs: 1 },
    ]);
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s789-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, 'wiki', 'a.md'), '# lower\n');
      await writeFile(join(root, 'wiki', 'a.MD'), '# upper\n');
      const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
      await expect(repairIndex({ config, store, baseDir: root })).rejects.toThrow('对应多个文件');
    } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
  });

  it('buildPlan 在编译前拒绝 pageKey 冲突', async () => {
    vi.spyOn(scanModule, 'scanMarkdown').mockResolvedValue([]).mockResolvedValueOnce([]).mockResolvedValueOnce([
      { path: 'a.md', contentHash: '1', size: 1, mtimeMs: 1 },
      { path: 'a.MD', contentHash: '2', size: 1, mtimeMs: 1 },
    ]);
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s797-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
      await expect(buildPlan({ config, store, baseDir: root })).rejects.toThrow('对应多个文件');
    } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
  });

  it('runLintSuite 在修改问题状态前拒绝 pageKey 冲突', async () => {
    vi.spyOn(scanModule, 'scanMarkdown').mockResolvedValue([
      { path: 'a.md', contentHash: '1', size: 1, mtimeMs: 1 },
      { path: 'a.MD', contentHash: '2', size: 1, mtimeMs: 1 },
    ]);
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s789-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, 'wiki', 'a.md'), '# lower\n');
      await writeFile(join(root, 'wiki', 'a.MD'), '# upper\n');
      const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
      await expect(runLintSuite({ config, store, baseDir: root })).rejects.toThrow('对应多个文件');
      expect(await store.listIssues()).toEqual([]);
    } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
  });
});
