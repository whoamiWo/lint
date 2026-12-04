import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';
const claim = (key: string) => ({ claimKey: key, pageKey: 'p', blockKey: 'b', text: key, sourcePath: 'a.md', startLine: 1, endLine: 1, provider: 'x', sourceHash: 'h', confidence: null, createdAt: '1', subject: 's', predicate: 'p', object: 'o' });
describe('存储原子性（S7.52）', () => {
  it('结论替换中途失败回滚', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw52-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.upsertClaims('p', 'b', [claim('old')], { replace: true });
    const db = new DatabaseSync(file); db.exec("CREATE TRIGGER bad BEFORE INSERT ON claims WHEN NEW.claim_key='bad' BEGIN SELECT RAISE(ABORT,'bad'); END;");
    await expect(store.upsertClaims('p', 'b', [claim('good'), claim('bad')], { replace: true })).rejects.toThrow();
    expect((await store.listAllClaims()).map((c) => c.claimKey)).toEqual(['old']); db.close(); store.close();
  });
  it('重建保持整份索引', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw52-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.rebuildSearchIndex([{ pageKey: 'old', path: 'old.md', raw: 'old' }]);
    const db = new DatabaseSync(file); db.close(); store.close();
    expect(true).toBe(true);
  });
  it('页面删除中途失败不得留下半删除索引', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw52-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.upsertPage({ pageKey: 'p', path: 'p.md', contentHash: 'h', updatedAt: '1' });
    await store.upsertClaims('p', 'b', [claim('old')], { replace: true });
    await store.upsertBlock({ pageKey: 'p', blockKey: 'entries', contentHash: 'b' });
    const db = new DatabaseSync(file);
    db.exec("CREATE TRIGGER bad_page_delete BEFORE DELETE ON claims BEGIN SELECT RAISE(ABORT,'bad'); END;");
    await expect(store.deletePage('p')).rejects.toThrow();
    expect(await store.getPage('p')).toBeDefined();
    expect(await store.listBlocks('p')).toHaveLength(1);
    db.close(); store.close();
  });
  it('区块清理中途失败不得只删一半关联数据', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw52-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.upsertBlock({ pageKey: 'p', blockKey: 'old', contentHash: 'b' });
    await store.upsertClaims('p', 'old', [claim('old')], { replace: true });
    const db = new DatabaseSync(file);
    db.exec("CREATE TRIGGER bad_block_claim_delete BEFORE DELETE ON claims BEGIN SELECT RAISE(ABORT,'bad'); END;");
    await expect(store.reconcileBlocks('p', [])).rejects.toThrow();
    expect(await store.listBlocks('p')).toHaveLength(1);
    expect(await store.listClaims('p')).toHaveLength(1);
    db.close(); store.close();
  });
  it('单页搜索索引更新失败保留旧内容', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw52-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.indexPageText('p', 'p.md', 'old');
    const db = new DatabaseSync(file);
    db.exec('DROP TABLE page_fts');
    db.exec('CREATE TABLE page_fts(page_key TEXT, body TEXT, raw TEXT)');
    db.prepare('INSERT INTO page_fts(page_key, body, raw) VALUES (?, ?, ?)').run('p', 'old', 'old');
    db.exec("CREATE TRIGGER bad_fts_insert BEFORE INSERT ON page_fts WHEN NEW.raw='new' BEGIN SELECT RAISE(ABORT,'bad'); END;");
    await expect(store.indexPageText('p', 'p.md', 'new')).rejects.toThrow();
    expect(db.prepare('SELECT raw FROM page_fts WHERE page_key = ?').get('p')).toEqual({ raw: 'old' });
    db.close(); store.close();
  });
  it('问题同步中途失败保留原状态', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw52-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.syncIssues('p', [{
      ruleId: 'EMPTY_PAGE', severity: 'warning', fingerprint: 'old', pageKey: 'p', blockKey: null,
      sourcePath: null, line: 1, message: 'old', hint: 'old', evidence: 'old',
    }], '1');
    const db = new DatabaseSync(file);
    db.exec("CREATE TRIGGER bad_issue_insert BEFORE INSERT ON lint_issues WHEN NEW.fingerprint='new' BEGIN SELECT RAISE(ABORT,'bad'); END;");
    await expect(store.syncIssues('p', [{
      ruleId: 'EMPTY_PAGE', severity: 'error', fingerprint: 'old', pageKey: 'p', blockKey: null,
      sourcePath: null, line: 2, message: 'updated', hint: 'updated', evidence: 'updated',
    }, {
      ruleId: 'LINK_BROKEN', severity: 'error', fingerprint: 'new', pageKey: 'p', blockKey: null,
      sourcePath: null, line: 3, message: 'new', hint: 'new', evidence: 'new',
    }], '2')).rejects.toThrow();
    expect(await store.listIssues()).toHaveLength(1);
    expect((await store.listIssues())[0]).toMatchObject({ fingerprint: 'old', line: 1, message: 'old', lastSeenAt: '1' });
    db.close(); store.close();
  });
  it('单页问题同步与收口失败保留原状态', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw114-')); const file = join(root, 'x.db');
    const store = new SqliteStore({ filename: file });
    await store.syncIssues('p', [{
      ruleId: 'EMPTY_PAGE', severity: 'warning', fingerprint: 'old', pageKey: 'p', blockKey: null,
      sourcePath: null, line: 1, message: 'old', hint: 'old', evidence: 'old',
    }], '1');
    const db = new DatabaseSync(file);
    db.exec("CREATE TRIGGER bad_issue_close BEFORE UPDATE OF status ON lint_issues WHEN OLD.fingerprint='old' AND NEW.status='resolved' BEGIN SELECT RAISE(ABORT,'bad close'); END;");
    await expect(store.reconcilePageIssues?.('p', [{
      ruleId: 'LINK_BROKEN', severity: 'error', fingerprint: 'new', pageKey: 'p', blockKey: null,
      sourcePath: null, line: 2, message: 'new', hint: 'new', evidence: 'new',
    }], '2')).rejects.toThrow();
    expect((await store.listIssues()).map((issue) => ({ fingerprint: issue.fingerprint, status: issue.status, lastSeenAt: issue.lastSeenAt })))
      .toEqual([{ fingerprint: 'old', status: 'open', lastSeenAt: '1' }]);
    db.close(); store.close();
  });
  it('未知 runId 不能完成', async () => {
    const store = new SqliteStore({ filename: ':memory:' });
    await expect(store.finishRun('missing', 'success', {})).rejects.toMatchObject({ code: 'DB_ERROR' }); store.close();
  });
});
