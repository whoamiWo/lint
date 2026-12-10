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
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it('字段不合法时说的是字段，不是「JSON 不合法」', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s746-'));
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      // 合法 JSON：只是 providers 选了 openai 却没给 model。
      await writeFile(
        join(root, '.lintwiki', 'config.json'),
        JSON.stringify({ sources: 'sources', wiki: 'wiki', providers: { default: 'openai' } }),
        'utf8',
      );
      let caught: unknown;
      try {
        await openWorkspace(root);
      } catch (error) {
        caught = error;
      }
      const error = caught as { code?: string; message?: string };
      expect(error.code).toBe('CONFIG_INVALID');
      expect(error.message).toContain('providers.model');
      expect(error.message).not.toContain('不是合法的 JSON');
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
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
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
