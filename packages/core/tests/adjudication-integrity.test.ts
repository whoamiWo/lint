import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adjudicationsHash } from '../src/plan/build-plan';
import { runLintSuite } from '../src/lint/run-suite';
import { parseConfig } from '../src/config/schema';

const root = await mkdtemp(join(tmpdir(), 'lintwiki-history-integrity-'));

describe('裁决历史完整性', () => {
  it('损坏的非空历史不能静默生成哈希或 lint', async () => {
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await mkdir(join(root, 'wiki'), { recursive: true });
      await writeFile(join(root, '.lintwiki', 'adjudications.jsonl'), '{bad json\n');
      await expect(adjudicationsHash(root)).rejects.toMatchObject({ code: 'IO_ERROR' });
      const store = { listIssues: async () => [], reconcilePageIssues: async () => ({ created: 0, reopened: 0, resolved: 0 }) };
      await expect(runLintSuite({ config: parseConfig({ sources: 'sources', wiki: 'wiki' }), store: store as never, baseDir: root })).rejects.toMatchObject({ code: 'DB_ERROR' });
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
