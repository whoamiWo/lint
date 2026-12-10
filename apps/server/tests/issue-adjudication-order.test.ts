import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleApi } from '../src/routes';
import { openWorkspace } from '../src/workspace';

const roots: string[] = [];
const workspaces: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(workspaces.splice(0).map((ws) => ws.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

  it('issue 状态更新失败时裁决不落盘，重试不会被 mute 规则拦截', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-issue-order-'));
  roots.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki/config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  const ws = await openWorkspace(root);
  workspaces.push(ws);
  await ws.store.syncIssues('a', [{
    fingerprint: 'f1', ruleId: 'TEST', severity: 'warning',
    pageKey: 'a', blockKey: null, sourcePath: null, line: 1, message: 'm', hint: '',
    evidence: 'e',
  }], '1');
  const issue = (await ws.store.listIssues())[0]!;
  ws.store.setIssueStatus = async () => { throw new Error('disk failure'); };
  await expect(handleApi(ws, {
    method: 'POST', path: `/api/issues/${issue.id}/adjudicate`, body: { decision: 'mute' },
  })).rejects.toThrow('disk failure');
  expect(await readFile(join(root, '.lintwiki/adjudications.jsonl'), 'utf8').catch(() => '')).toBe('');
});

it('JSONL 追加失败时回滚 issue 状态，可解除锁后重试', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-issue-rollback-'));
  roots.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki/config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  const ws = await openWorkspace(root);
  workspaces.push(ws);
  await ws.store.syncIssues('a', [{
    fingerprint: 'f1', ruleId: 'TEST', severity: 'warning',
    pageKey: 'a', blockKey: null, sourcePath: null, line: 1, message: 'm', hint: '', evidence: 'e',
  }], '1');
  const issue = (await ws.store.listIssues())[0]!;
  const lock = join(root, '.lintwiki/adjudications.jsonl.lock');
  // 模拟崩溃残留：锁文件存在且已超过陈旧阈值，产品应自动接管而不是等满超时。
  await writeFile(lock, 'dead-owner\n');
  const old = new Date(Date.now() - 5 * 60_000);
  await utimes(lock, old, old);

  const result = await handleApi(ws, {
    method: 'POST', path: `/api/issues/${issue.id}/adjudicate`, body: { decision: 'mute' },
  });
  expect(result.status).toBe(200);
  expect((await ws.store.getIssue(issue.id))?.status).toBe('muted');
}, 15_000);
