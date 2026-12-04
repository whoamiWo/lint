import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer } from '../src/index';

const directories: string[] = [];
const TOKEN = 'test-token';

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-api-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(
    join(root, '.lintwiki', 'config.json'),
    JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
  );
  await writeFile(join(root, 'sources', 'note.md'), '# Note\n\n## 要点\n- 一条要点\n');
  return root;
}

const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

async function serve(root: string) {
  const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
  open.push(instance.close);
  return {
    url: instance.url,
    async get(path: string) {
      const response = await fetch(`${instance.url}${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    },
    async post(path: string, body?: unknown) {
      const response = await fetch(`${instance.url}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    },
  };
}

describe('本地 API', () => {
  it('未授权访问被拒绝', async () => {
    const root = await workspace();
    const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
    open.push(instance.close);

    const response = await fetch(`${instance.url}/api/status`);
    expect(response.status).toBe(401);
  });

  it('status 返回健康概览且不调用模型', async () => {
    const root = await workspace();
    const api = await serve(root);
    const { status, body } = await api.get('/api/status');

    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true });
    expect(body.counts).toBeDefined();
  });

  it('preview → apply 全流程可用，且应用后问题可查', async () => {
    const root = await workspace();
    const api = await serve(root);

    const preview = await api.post('/api/preview');
    expect(preview.status).toBe(200);
    const planId = preview.body.planId;
    expect(typeof planId).toBe('string');

    const detail = await api.get(`/api/plans/${String(planId)}`);
    expect(detail.status).toBe(200);

    const applied = await api.post(`/api/plans/${String(planId)}/apply`, { confirm: true });
    expect(applied.status).toBe(200);

    const issues = await api.get('/api/issues');
    expect(issues.status).toBe(200);
    expect(Array.isArray(issues.body.issues)).toBe(true);
  });

  it('未确认的 apply 被拒绝', async () => {
    const root = await workspace();
    const api = await serve(root);
    const preview = await api.post('/api/preview');
    const applied = await api.post(`/api/plans/${String(preview.body.planId)}/apply`, {});

    expect(applied.status).toBe(400);
    expect(String(applied.body.code)).toBeTruthy();
  });

  it('plan 失效时返回 409', async () => {
    const root = await workspace();
    const api = await serve(root);
    const preview = await api.post('/api/preview');
    await writeFile(join(root, 'sources', 'note.md'), '# Note\n\n## 要点\n- 改过的要点\n');

    const applied = await api.post(`/api/plans/${String(preview.body.planId)}/apply`, { confirm: true });
    expect(applied.status).toBe(409);
    expect(applied.body.code).toBe('PLAN_STALE');
  });

  it('问题裁决写入 JSONL，重开服务后仍可读到', async () => {
    const root = await workspace();
    const api = await serve(root);
    const first = await api.post('/api/preview');
    await api.post(`/api/plans/${String(first.body.planId)}/apply`, { confirm: true });
    await writeFile(join(root, 'wiki', 'note.md'), '# Note\n\n<!-- wiki:auto:start key=summary -->\n来源：`note.md`\n<!-- wiki:auto:end key=summary -->\n\n<!-- wiki:auto:start key=entries -->\n- [[gone]]\n<!-- wiki:auto:end key=entries -->\n');
    const second = await api.post('/api/preview');
    await api.post(`/api/plans/${String(second.body.planId)}/apply`, { confirm: true });

    const issues = await api.get('/api/issues');
    const list = issues.body.issues as Array<{ id: string }>;
    const target = list.find(() => true);
    expect(target).toBeDefined();
    if (!target) throw new Error('缺少测试用问题');

    const invalid = await api.post(`/api/issues/${target.id}/adjudicate`, {
      decision: 'mute', note: { bad: true }, actor: ['bad'],
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ code: 'CONFIG_INVALID', details: { field: 'actor' } });
    const before = await api.get('/api/issues');
    expect((before.body.issues as Array<{ id: string; status: string }>)
      .find((issue) => issue.id === target.id)?.status).toBe('open');

    const adjudicated = await api.post(`/api/issues/${target.id}/adjudicate`, {
      decision: 'mute',
      note: '这是已知问题',
    });
    expect(adjudicated.status).toBe(200);

    const reopened = await serve(root);
    const after = await reopened.get('/api/issues');
    const muted = (after.body.issues as Array<{ id: string; status: string }>).find((issue) => issue.id === target.id);
    expect(muted?.status).toBe('muted');
  });

  it('页面详情可读，且返回自动区块状态', async () => {
    const root = await workspace();
    const api = await serve(root);
    const preview = await api.post('/api/preview');
    await api.post(`/api/plans/${String(preview.body.planId)}/apply`, { confirm: true });

    const page = await api.get('/api/pages/note');
    expect(page.status).toBe(200);
    expect(page.body.pageKey).toBe('note');
    expect(Array.isArray(page.body.blocks)).toBe(true);
  });

  it('编码的 .. 不能把页面读取带出 wiki 目录', async () => {
    // 回归：/api/pages/<key> 曾直接用 join(wikiDir, key + '.md')，
    // URL 里的 ..%2F 解码后可以读到 wiki 同龄的 sources 目录。
    const root = await workspace();
    await writeFile(join(root, 'sources', 'secret.md'), '# 不该被页面接口返回\n');
    const api = await serve(root);

    const escaped = await api.get('/api/pages/..%2Fsources%2Fsecret');
    expect(escaped.status).toBe(404);
    expect(escaped.body.code).toBe('NOT_FOUND');

    // 越过整个工作区也必须 404。
    const outside = await api.get('/api/pages/..%2F..%2F..%2Foutside');
    expect(outside.status).toBe(404);
  });

  it('未知页面返回 404 而非空响应', async () => {
    const root = await workspace();
    const api = await serve(root);
    const page = await api.get('/api/pages/not-exist');
    expect(page.status).toBe(404);
    expect(page.body.code).toBe('NOT_FOUND');
  });
});
