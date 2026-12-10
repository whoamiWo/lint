import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveOpenTarget } from '../src/open';
import { openWorkspace } from '../src/workspace';

const roots: string[] = [];
const workspaces: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

describe('外部打开的真实路径（S7.142）', () => {
  it('页面链接指向工作区外时拒绝打开', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'lintwiki-open-realpath-'));
    roots.push(temp);
    const root = join(temp, 'workspace');
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'));
    await mkdir(join(root, 'wiki'));
    await mkdir(join(temp, 'outside'));
    await writeFile(join(root, '.lintwiki/config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
    await writeFile(join(temp, 'outside/secret.md'), '不应打开');
    await symlink(join(temp, 'outside/secret.md'), join(root, 'wiki/a.md'), 'file');
    const workspace = await openWorkspace(root);
    workspaces.push(workspace);
    expect(resolveOpenTarget(workspace, 'page', 'a')).toEqual({ ok: false, reason: '目标不在工作区内。' });
  });
});
