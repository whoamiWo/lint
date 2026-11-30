import { describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { runExtractCommand } from '../src/commands/extract';

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function remoteWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-remote-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({
      sources: 'sources',
      wiki: 'wiki',
      pageMapping: { strategy: 'directory' },
      providers: { default: 'openai', model: 'gpt-4o-mini' },
    }),
  );
  await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条要点\n');
  return root;
}

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      out: (text: string) => (stdout += text),
      err: (text: string) => (stderr += text),
    },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

describe('远端模型授权闸门', () => {
  it('未授权时零 HTTP 请求，并给出明确授权提示', async () => {
    const root = await remoteWorkspace();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const output = capture();

    const code = await runExtractCommand({
      cwd: root,
      source: 'a.md',
      out: output.io.out,
      err: output.io.err,
    });

    expect(code).toBe(2);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(output.stderr()).toContain('--allow-remote');
    expect(output.stderr()).toContain('gpt-4o-mini');
  });

  it('授权后才允许请求远端，且失败仍回退本地', async () => {
    const root = await remoteWorkspace();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    );
    const output = capture();

    const code = await runExtractCommand({
      cwd: root,
      source: 'a.md',
      allowRemote: true,
      out: output.io.out,
      err: output.io.err,
    });

    expect(code).toBe(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(output.stdout()).toContain('已从 openai 回退');
  });

  it('本地 provider 不需要授权', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-local-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(
      join(root, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 一条要点\n');

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const output = capture();
    const code = await runExtractCommand({ cwd: root, source: 'a.md', out: output.io.out, err: output.io.err });

    expect(code).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
