import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/store';

describe('问题状态记录边界（S7.79）', () => {
  it('损坏的状态和严重度不得伪装成 open/info', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-issue-state-'));
    try {
      const filename = join(root, 'index.sqlite');
      const store = new SqliteStore({ filename });
      await store.syncIssues('p', [{ ruleId: 'LINK_BROKEN', severity: 'error', fingerprint: 'f', pageKey: 'p', blockKey: null, sourcePath: 'a.md', line: 1, message: 'x', hint: 'x', evidence: 'x' }], '1');
      const issue = (await store.listIssues({ pageKey: 'p' }))[0];
      if (!issue) throw new Error('missing issue');
      store.close();
      const db = new DatabaseSync(filename);
      db.prepare('UPDATE lint_issues SET status = ?, severity = ? WHERE id = ?').run('corrupt', 'fatal', issue.id);
      db.close();

      const reopened = new SqliteStore({ filename });
      try {
        await expect(reopened.getIssue(issue.id)).rejects.toMatchObject({ code: 'DB_ERROR' });
      } finally {
        reopened.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
