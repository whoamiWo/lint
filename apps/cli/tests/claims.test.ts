import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runExtractCommand } from '../src/commands/extract';
import { runClaimsCommand } from '../src/commands/claims';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-claims-cli-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条要点\n');
  return root;
}

function capture() {
  let out = '';
  let err = '';
  return { io: { out: (text: string) => (out += text), err: (text: string) => (err += text) }, out: () => out, err: () => err };
}

async function seed(root: string): Promise<string> {
  const output = capture();
  await runExtractCommand({ cwd: root, source: 'a.md', persist: true, out: output.io.out, err: output.io.err });
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  const claims = await store.listAllClaims();
  await store.close();
  return claims[0]?.claimKey ?? '';
}

describe('claims 命令', () => {
  it('list 显示候选状态', async () => {
    const root = await workspace();
    await seed(root);
    const output = capture();
    const code = await runClaimsCommand({ cwd: root, action: 'list', out: output.io.out, err: output.io.err });

    expect(code).toBe(0);
    expect(output.out()).toContain('[candidate]');
    expect(output.out()).toContain('一条要点');
  });

  it('accept 写入带 payload 的裁决事件', async () => {
    const root = await workspace();
    const key = await seed(root);
    const output = capture();
    const code = await runClaimsCommand({ cwd: root, action: 'accept', key, out: output.io.out, err: output.io.err });

    expect(code).toBe(0);
    const jsonl = await readFile(join(root, '.lintwiki', 'adjudications.jsonl'), 'utf8');
    const event = JSON.parse(jsonl.trim().split('\n').at(-1) ?? '{}');
    expect(event.decision).toBe('accept');
    expect(event.targetType).toBe('claim');
    expect(event.payload.text).toBe('一条要点');
    expect(event.payload.startLine).toBe(4);
  });

  it('reject 后状态变为 rejected 且不带 payload', async () => {
    const root = await workspace();
    const key = await seed(root);
    await runClaimsCommand({ cwd: root, action: 'reject', key, note: '证据不足', out: () => {}, err: () => {} });

    const output = capture();
    await runClaimsCommand({ cwd: root, action: 'list', out: output.io.out, err: output.io.err });
    expect(output.out()).toContain('[rejected]');

    const jsonl = await readFile(join(root, '.lintwiki', 'adjudications.jsonl'), 'utf8');
    expect(JSON.parse(jsonl.trim().split('\n').at(-1) ?? '{}').payload).toBeUndefined();
  });

  it('未知 key 返回 2 且不写文件', async () => {
    const root = await workspace();
    await seed(root);
    const output = capture();
    const code = await runClaimsCommand({ cwd: root, action: 'accept', key: 'nope', out: output.io.out, err: output.io.err });

    expect(code).toBe(2);
    expect(output.err()).toContain('找不到');
    await expect(readFile(join(root, '.lintwiki', 'adjudications.jsonl'), 'utf8')).rejects.toThrow();
  });
});
