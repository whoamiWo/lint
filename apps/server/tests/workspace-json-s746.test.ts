import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeWorkspace, openWorkspace } from '../src/workspace';

describe('工作区配置损坏（S7.46）', () => {
  it('损坏的 JSON 是 CONFIG_INVALID，而不是裸 SyntaxError', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s746-'));
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await writeFile(join(root, '.lintwiki', 'config.json'), '{', 'utf8');
      await expect(openWorkspace(root)).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('合法配置正常加载，并重载同一契约', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s746-'));
    const workspace = await openWorkspace(root);
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await initializeWorkspace(workspace, { sources: 'sources', wiki: 'wiki' });
      expect(workspace.needsInit).toBe(false);
    } finally {
      await workspace.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
