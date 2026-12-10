import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { appendAdjudicationToFile } from '@lintwiki/core/adjudication/append';
import { parseConfig } from '@lintwiki/core/config/schema';
import { repairIndex } from '@lintwiki/core/recovery/repair-index';
import { SqliteStore } from '@lintwiki/storage';

describe('删除来源后的人工裁决（S7.165）', () => {
  it('重建共享页面不抹掉另一来源已接受结论', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s7165-'));
    await mkdir(join(root, 'sources'));
    await mkdir(join(root, 'wiki'));
    const source = (text: string) => `---\nwiki_page: p\n---\n# P\n`;
    await writeFile(join(root, 'sources', 'a.md'), source('A'));
    await writeFile(join(root, 'sources', 'b.md'), source('B'));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      for (const path of ['a.md', 'b.md']) {
        await appendAdjudicationToFile(join(root, '.lintwiki', 'adjudications.jsonl'), {
          id: `accepted-${path}`, targetType: 'claim', targetKey: `key-${path}`,
          decision: 'accept', actor: 'local-user', note: '', evidenceSnapshotHash: `${path}:1:1`,
          createdAt: '2026-01-01T00:00:00Z',
          payload: { text: `Accepted ${path}`, sourcePath: path, startLine: 1, endLine: 1, provider: 'local-deterministic' },
        });
      }
      const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
      const applyOnce = async () => {
        const plan = await buildPlan({ config, store, baseDir: root });
        await applyPlan({ config, store, planId: plan.id, baseDir: root });
      };
      await applyOnce();
      await rm(join(root, 'sources', 'a.md'));
      await applyOnce();
      await writeFile(join(root, 'sources', 'b.md'), `${source('B')}- New B\n`);
      await applyOnce();
      const page = await readFile(join(root, 'wiki', 'p.md'), 'utf8');
      expect(page).toContain('Accepted a.md');
      expect(page).toContain('Accepted b.md');
      expect((await store.listAllClaims()).some((claim) => claim.text === 'Accepted a.md')).toBe(true);
      await repairIndex({ config, store, baseDir: root });
      expect((await store.listAllClaims()).some((claim) => claim.text === 'Accepted a.md')).toBe(true);
    } finally {
      await store.close();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
