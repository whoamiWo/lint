import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWorkspace, reloadWorkspace } from '../src/workspace';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));
});

async function workspaceWithConfig(sources: string, wiki = 'wiki') {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-workspace-path-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources, wiki }));
  return root;
}

describe('工作区根目录配置边界（S7.78）', () => {
  it('配置不能把来源或 Wiki 目录解析到工作区外', async () => {
    for (const [sources, wiki] of [['../outside', 'wiki'], ['sources', 'wiki/..'], ['sources', '/outside']] as const) {
      const root = await workspaceWithConfig(sources, wiki);
      await expect(openWorkspace(root)).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    }
  });

  it('工作区内指向外部的来源符号链接也被拒绝', async () => {
    const root = await workspaceWithConfig('sources');
    const outside = await mkdtemp(join(tmpdir(), 'lintwiki-outside-'));
    directories.push(outside);
    await symlink(outside, join(root, 'sources'), 'junction');
    await expect(openWorkspace(root)).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
  });

  it('reload 同样不能把目录改到工作区外', async () => {
    const root = await workspaceWithConfig('sources');
    await mkdir(join(root, 'sources'));
    await mkdir(join(root, 'wiki'));
    const workspace = await openWorkspace(root);
    const original = workspace.sourcesDir;
    await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: '../outside', wiki: 'wiki' }));
    await expect(reloadWorkspace(workspace)).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
    expect(workspace.sourcesDir).toBe(original);
    expect(workspace.wikiDir).toBe(resolve(root, 'wiki'));
    await workspace.close();
  });
});
