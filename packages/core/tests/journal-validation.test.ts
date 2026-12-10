import { expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJournal } from '../src/recovery/journal';

it('journal beforeHash 只允许空值或字符串', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-journal-hash-'));
  try {
    await mkdir(join(root, '.lintwiki', 'recovery'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'recovery', 'run-r.json'), JSON.stringify({
      runId: 'r', planId: 'p', status: 'failed_recoverable',
      startedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: 42, afterHash: 'H', writeStatus: 'written' }],
    }));
    expect(await readJournal(root, 'r')).toMatchObject({ kind: 'corrupt' });
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
