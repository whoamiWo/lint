import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runExtractCommand } from '../src/commands/extract';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined)));
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-extract-persist-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条要点\n');
  return root;
}

function capture() {
  let stdout = '';
  let stderr = '';
  return { io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) }, stdout: () => stdout, stderr: () => stderr };
}

describe('extract persist', () => {
  it('persist 只写候选索引，不修改 Markdown/Wiki', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runExtractCommand({ cwd: root, source: 'a.md', persist: true, out: output.io.out, err: output.io.err });

    expect(code).toBe(0);
    expect(output.stdout()).toContain('已持久化');
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect(await store.listClaims('a')).toHaveLength(1);
    expect((await store.listProvenance('a')).find((item) => item.blockKey === 'claims')?.provider).toBe('local-deterministic');
    await store.close();
  });

  it('重复 persist 不产生重复 Claim', async () => {
    const root = await workspace();
    const first = capture();
    const second = capture();
    await runExtractCommand({ cwd: root, source: 'a.md', persist: true, out: first.io.out, err: first.io.err });
    await runExtractCommand({ cwd: root, source: 'a.md', persist: true, out: second.io.out, err: second.io.err });

    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    expect(await store.listClaims('a')).toHaveLength(1);
    await store.close();
  });
});
