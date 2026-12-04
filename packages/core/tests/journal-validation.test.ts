import { expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJournal } from '../src/recovery/journal';

it('journal 时间戳必须是有效日期', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-journal-time-'));
  try {
    await mkdir(join(root, '.lintwiki', 'recovery'), { recursive: true });
    for (const field of ['startedAt', 'updatedAt']) {
      await writeFile(join(root, '.lintwiki', 'recovery', 'run-r.json'), JSON.stringify({
        runId: 'r', planId: 'p', status: 'failed_recoverable',
        startedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
        files: [], [field]: 'not-a-date',
      }));
      expect(await readJournal(root, 'r')).toMatchObject({ kind: 'corrupt' });
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
