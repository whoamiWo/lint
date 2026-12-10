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
import { isRealPathWithin } from '../src/fs/path-guard';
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
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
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
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });

  it('buildPlan 拒绝来源符号链接越界', async () => {
    vi.spyOn(scanModule, 'scanMarkdown').mockResolvedValueOnce([
      { path: 'leak.md', contentHash: '1', size: 1, mtimeMs: 1 },
    ]);
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s801-'));
    const outside = await mkdtemp(join(tmpdir(), 'lintwiki-s801-outside-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await mkdir(join(root, 'sources'), { recursive: true });
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(outside, 'secret.md'), '# secret\n');
      const { symlink } = await import('node:fs/promises');
      await symlink(join(outside, 'secret.md'), join(root, 'sources', 'leak.md'), 'file');
      await expect(buildPlan({ config: parseConfig({ sources: 'sources', wiki: 'wiki' }), store, baseDir: root }))
        .rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });

  it('repairIndex 拒绝 Wiki 符号链接文件读取站外内容', async () => {
    vi.spyOn(scanModule, 'scanMarkdown').mockResolvedValue([]).mockResolvedValueOnce([]).mockResolvedValueOnce([
      { path: 'leak.md', contentHash: '1', size: 1, mtimeMs: 1 },
    ]);
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s800-'));
    const outside = await mkdtemp(join(tmpdir(), 'lintwiki-s800-outside-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await mkdir(join(root, 'sources'), { recursive: true });
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(outside, 'secret.md'), '# secret\n');
      const { symlink } = await import('node:fs/promises');
      await symlink(join(outside, 'secret.md'), join(root, 'wiki', 'leak.md'), 'file');
      await expect(repairIndex({ config: parseConfig({ sources: 'sources', wiki: 'wiki' }), store, baseDir: root }))
        .rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });

  it('runLintSuite 拒绝 Wiki 符号链接越界', async () => {
    vi.spyOn(scanModule, 'scanMarkdown').mockResolvedValue([
      { path: 'leak.md', contentHash: '1', size: 1, mtimeMs: 1 },
    ]);
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s802-'));
    const outside = await mkdtemp(join(tmpdir(), 'lintwiki-s802-outside-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(outside, 'secret.md'), '# secret\n');
      const { symlink } = await import('node:fs/promises');
      await symlink(join(outside, 'secret.md'), join(root, 'wiki', 'leak.md'), 'file');
      await expect(runLintSuite({ config: parseConfig({ sources: 'sources', wiki: 'wiki' }), store, baseDir: root }))
        .rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });

  it('重建索引清除已删除来源对应的孤立候选结论', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s799-'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      await mkdir(join(root, 'sources'), { recursive: true });
      await mkdir(join(root, 'wiki', 'a'), { recursive: true });
      await store.upsertSource({ path: 'old.md', contentHash: '1', size: 1, mtimeMs: 1, title: null, pageKey: 'a' });
      await store.upsertClaims('a', 'claims', [{
        claimKey: 'orphan', pageKey: 'a', blockKey: 'claims', text: '旧结论', sourcePath: 'old.md',
        startLine: 1, endLine: 1, provider: 'local', sourceHash: '1', confidence: 1,
        createdAt: '1', subject: '', predicate: '', object: '',
      }], { replace: true });
      await repairIndex({ config: parseConfig({ sources: 'sources', wiki: 'wiki' }), store, baseDir: root });
      expect(await store.listAllClaims()).toEqual([]);
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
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
    } finally { await store.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });
});
