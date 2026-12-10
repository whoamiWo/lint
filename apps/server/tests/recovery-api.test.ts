import { createHash } from 'node:crypto';

const H_OLD = createHash('sha256').update('H_OLD').digest('hex');
const H_NEW = createHash('sha256').update('H_NEW').digest('hex');
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createJournal, markCompleted, markFailed } from '@lintwiki/core/recovery/journal';
import { handleApi } from '../src/routes';
import { ERROR_MESSAGES, buildPlan } from '@lintwiki/core';
import { openWorkspace } from '../src/workspace';
import { startServer } from '../src/index';

const directories: string[] = [];
const TOKEN = 'test-token';

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-recovery-api-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  return root;
}

const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

describe('恢复接口的错误体', () => {
  it('无法安全恢复时仍给出可读说明，而不是空壳错误码', async () => {
    // 回归：RECOVERY_UNSAFE 不在错误码表里，返回体只有 code，
    // 界面拿不到 message/hint，用户只看到一个空白的失败提示。
    const root = await workspace();
    await writeFile(join(root, 'wiki', 'a.md'), '被第三方改过的内容\n');
    await createJournal(root, {
      runId: 'r-unsafe',
      planId: 'p1',
      startedAt: '2026-01-01T00:00:00.000Z',
      files: [{ path: 'a.md', beforeHash: H_OLD, afterHash: H_NEW }],
    });
    await markFailed(root, 'r-unsafe', '索引失败');

    const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
    open.push(instance.close);
    const response = await fetch(`${instance.url}/api/recovery/r-unsafe/recover`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: '{}',
    });
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(409);
    expect(body.code).toBe('RECOVERY_UNSAFE');
    expect(typeof body.message).toBe('string');
    expect((body.message as string).length).toBeGreaterThan(0);
    expect(body.message).toBe(ERROR_MESSAGES.RECOVERY_UNSAFE);
    expect(typeof body.hint).toBe('string');
    expect((body.hint as string).length).toBeGreaterThan(0);
  });
  it('写入前中断的恢复把计划释放回 planned', async () => {
    const root = await workspace();
    const ws = await openWorkspace(root);
    try {
      const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
      expect(await ws.store.claimPlan(plan.id)).toBe(true);
      await createJournal(root, {
        runId: 'r-before', planId: plan.id, startedAt: '1',
        files: [{ path: 'topics/note.md', beforeHash: null, afterHash: H_NEW }],
      });
      await markFailed(root, 'r-before', 'rename 前中断');
      const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
      open.push(instance.close);
      const response = await fetch(`${instance.url}/api/recovery/r-before/recover`, {
        method: 'POST', headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(response.status).toBe(200);
      expect((await ws.store.getPlan(plan.id))?.status).toBe('planned');
    } finally { await ws.close(); }
  });
});

describe('恢复终态重试（S7.166）', () => {
  it('journal 已 completed 时仍收口 applying 计划', async () => {
    const root = await workspace();
    const ws = await openWorkspace(root);
    try {
      await writeFile(join(root, 'sources', 'a.md'), '# A\n');
      const plan = await buildPlan({ config: ws.config, store: ws.store, baseDir: root });
      await ws.store.claimPlan(plan.id);
      await createJournal(root, { runId: 'r-retry', planId: plan.id, startedAt: new Date().toISOString(), files: [] });
      await markCompleted(root, 'r-retry');
      const result = await handleApi(ws, { method: 'POST', path: '/api/recovery/r-retry/recover', body: {} });
      expect(result.status).toBe(200);
      expect((await ws.store.getPlan(plan.id))?.status).toBe('applied');
    } finally { await ws.close(); }
  });
});

describe('恢复记录的损坏与缺失', () => {
  it('journal 内容损坏时说明是损坏，而不是「找不到记录」', async () => {
    // 回归：loadJournal 把解析失败与文件不存在都返回 undefined，
    // inspectRecovery 于是报 missing-journal（「找不到 recovery journal」）。
    // 用户看到「找不到记录」会以为被自己删了，实际是文件坏了、还能手工抢救。
    const root = await workspace();
    await mkdir(join(root, '.lintwiki', 'recovery'), { recursive: true });
    await writeFile(join(root, '.lintwiki', 'recovery', 'run-broken.json'), '{ "runId": "broken", 半截');

    const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
    open.push(instance.close);
    const response = await fetch(`${instance.url}/api/recovery`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const body = (await response.json()) as { reports: Array<{ runId: string; status: string; blockers: string[] }> };
    const report = body.reports.find((item) => item.runId === 'broken');

    expect(report).toBeDefined();
    expect(report?.status).toBe('corrupt-journal');
    expect(report?.blockers.join(' ')).toContain('损坏');
  });
});
