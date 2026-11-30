import { describe, expect, it, afterEach } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildPlan } from '@lintwiki/core/plan/build-plan';
import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import { appendAdjudication } from '@lintwiki/core/adjudication/jsonl';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-claim-adjudicate-'));
  directories.push(root);
  const sources = join(root, 'sources');
  const wiki = join(root, 'wiki');
  await mkdir(sources, { recursive: true });
  await mkdir(wiki, { recursive: true });
  await writeFile(join(sources, 'a.md'), '# A\n\n## 要点\n- 本地要点\n');
  const config = parseConfig({ sources, wiki, pageMapping: { strategy: 'directory' } });
  return { root, sources, wiki, config };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function decide(root: string, decision: 'accept' | 'reject', claimKey: string) {
  const path = join(root, '.lintwiki', 'adjudications.jsonl');
  let existing = '';
  try {
    existing = await readFile(path, 'utf8');
  } catch {
    existing = '';
  }
  const event = {
    id: `evt-${claimKey}-${decision}`,
    targetType: 'claim' as const,
    targetKey: claimKey,
    decision,
    actor: 'test',
    note: '',
    evidenceSnapshotHash: 'snap',
    createdAt: new Date().toISOString(),
    ...(decision === 'accept'
      ? { payload: { text: '远端候选要点', sourcePath: 'a.md', startLine: 4, endLine: 4, provider: 'openai', model: 'm' } }
      : {}),
  };
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await writeFile(path, appendAdjudication(existing, event));
}

describe('Claim 裁决闭环', () => {
  it('accept 后条目出现在页面 entries', async () => {
    const ws = await setup();
    await decide(ws.root, 'accept', 'claim-remote-1');

    const store = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config: ws.config, store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store, planId: plan.id, baseDir: ws.root });

    const page = await readFile(join(ws.wiki, 'a.md'), 'utf8');
    expect(page).toContain('远端候选要点');
    expect(page).toContain('已接受');
    expect(page).toContain('本地要点');
    await store.close();
  });

  it('reject 后条目不出现', async () => {
    const ws = await setup();
    await decide(ws.root, 'reject', 'claim-remote-2');

    const store = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config: ws.config, store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store, planId: plan.id, baseDir: ws.root });

    const page = await readFile(join(ws.wiki, 'a.md'), 'utf8');
    expect(page).not.toContain('远端候选要点');
    await store.close();
  });

  it('删除 SQLite 后已接受内容仍可恢复（JSONL 为真源）', async () => {
    const ws = await setup();
    await decide(ws.root, 'accept', 'claim-remote-3');

    const first = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config: ws.config, store: first, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: first, planId: plan.id, baseDir: ws.root });
    await first.close();
    await rm(join(ws.root, '.lintwiki', 'index.sqlite'), { force: true });

    const rebuilt = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const second = await buildPlan({ config: ws.config, store: rebuilt, baseDir: ws.root });
    await applyPlan({ config: ws.config, store: rebuilt, planId: second.id, baseDir: ws.root });

    expect(await readFile(join(ws.wiki, 'a.md'), 'utf8')).toContain('远端候选要点');
    await rebuilt.close();
  });

  it('来源未变时接受新 Claim 也能生成新计划', async () => {
    const ws = await setup();
    const store = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });

    const first = await buildPlan({ config: ws.config, store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store, planId: first.id, baseDir: ws.root });
    expect(await readFile(join(ws.wiki, 'a.md'), 'utf8')).not.toContain('远端候选要点');

    // 来源文件完全未变，只新增一条 accepted 裁决
    await decide(ws.root, 'accept', 'claim-late');
    const second = await buildPlan({ config: ws.config, store, baseDir: ws.root });
    await store.close();

    expect(second.changedSources.map((change) => change.path)).toContain('a.md');
    expect(second.pages.some((page) => page.nextPageText?.includes('远端候选要点'))).toBe(true);
  });

  it('重复 accept 不产生重复条目', async () => {
    const ws = await setup();
    await decide(ws.root, 'accept', 'claim-remote-4');
    await decide(ws.root, 'accept', 'claim-remote-4');

    const store = new SqliteStore({ filename: join(ws.root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config: ws.config, store, baseDir: ws.root });
    await applyPlan({ config: ws.config, store, planId: plan.id, baseDir: ws.root });

    const page = await readFile(join(ws.wiki, 'a.md'), 'utf8');
    expect(page.split('远端候选要点').length - 1).toBe(1);
    await store.close();
  });
});
