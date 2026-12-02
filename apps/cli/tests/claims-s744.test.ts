import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAsync } from '../src/index';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

describe('claims 命令边界（S7.44）', () => {
  it('claims list 只展示候选，不混入页面条目', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-claims-s744-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    try {
      const base = {
        pageKey: 'topics/cache', sourcePath: 'a.md', startLine: 3, endLine: 3, provider: 'local-deterministic' as const,
        sourceHash: 'h', confidence: null, createdAt: '2026-01-01T00:00:00.000Z',
      };
      await store.upsertClaims('topics/cache', 'claims', [{
        ...base, claimKey: 'candidate-1', blockKey: 'claims', text: '候选结论。',
        subject: '缓存', predicate: '实现', object: 'Redis',
      }]);
      await store.upsertClaims('topics/cache', 'entries', [{
        ...base, claimKey: 'entry-1', blockKey: 'entries', text: '已应用条目。',
        subject: '', predicate: '', object: '',
      }]);
    } finally {
      await store.close();
    }

    const output = capture();
    const code = await runAsync(['claims', 'list'], output.io, root);
    expect(code).toBe(0);
    expect(output.stdout()).toContain('候选结论。');
    expect(output.stdout()).not.toContain('已应用条目。');
  });
});
