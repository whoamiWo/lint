import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '@lintwiki/storage/store';
import { runLintOnPage, makeIssue } from '../src/lint/engine';
import { runLintSuite } from '../src/lint/run-suite';
import { fingerprintIssue, legacyFingerprintIssue } from '../src/lint/fingerprint';
import { evidenceSnapshotHash, isIssueSuppressed } from '../src/adjudication/jsonl';
import type { AdjudicationEvent } from '../src/adjudication/types';
import { parseConfig } from '../src/config/schema';
import type { PlanPage } from '../src/plan/types';

const directories: string[] = [];
const stores: SqliteStore[] = [];

afterEach(async () => {
  // 先关闭数据库句柄，否则 Windows 下 rm 目录会被锁到超时。
  await Promise.all(stores.splice(0).map((store) => store.close().catch(() => undefined)));
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

function makeStore(root: string): SqliteStore {
  const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
  stores.push(store);
  return store;
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-s743-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  return root;
}

function draftFor(pageKey: string, line: number) {
  return makeIssue('LINK_BROKEN', { pageKey, line, evidence: 'nowhere' });
}

describe('人类裁决在行号漂移后保留', () => {
  it('指纹不含行号：同一问题只是行号变了，不该产出新的 open 记录', async () => {
    const root = await makeRoot();
    const store = makeStore(root);
    const first = await store.syncIssues('a', [{ ...draftFor('a', 3) }], '2026-01-01T00:00:00.000Z');
    expect(first.created).toBe(1);
    const [row] = await store.listIssues({ status: 'open' });
    expect(row).toBeDefined();
    await store.setIssueStatus(row!.id, 'muted');

    // 页面顶部插入两行：同一问题移动到第 5 行。
    const second = await store.syncIssues('a', [{ ...draftFor('a', 5) }], '2026-01-02T00:00:00.000Z');
    expect(second.created).toBe(0);

    const open = await store.listIssues({ status: 'open' });
    expect(open.map((issue) => issue.ruleId)).toEqual([]);
    const [muted] = await store.listIssues({ status: 'muted' });
    expect(muted?.line).toBe(5);
  });

  it('升级前按旧指纹（含行号）忽略的问题，仍能被沿用并迁移到新指纹', async () => {
    const root = await makeRoot();
    const store = makeStore(root);
    const legacy = legacyFingerprintIssue({ ruleId: 'LINK_BROKEN', pageKey: 'a', blockKey: null, line: 3, evidence: 'nowhere' });
    // 模拟旧版本已落库的 muted 记录。
    await store.syncIssues('a', [{ ...draftFor('a', 3), fingerprint: legacy }], '2026-01-01T00:00:00.000Z');
    const [row] = await store.listIssues({ status: 'open' });
    await store.setIssueStatus(row!.id, 'muted');

    const result = await store.syncIssues('a', [{ ...draftFor('a', 3) }], '2026-01-02T00:00:00.000Z');
    expect(result.created).toBe(0);
    expect(await store.listIssues({ status: 'open' })).toEqual([]);
    const [muted] = await store.listIssues({ status: 'muted' });
    expect(muted?.fingerprint).toBe(fingerprintIssue({ ruleId: 'LINK_BROKEN', pageKey: 'a', blockKey: null, evidence: 'nowhere' }));
  });

  it('证据快照哈希也不含行号：旧事件按旧哈希仍生效，新事件不受行号漂移影响', () => {
    const legacySnapshot = evidenceSnapshotHash(['LINK_BROKEN', 'a', '', '3', 'nowhere']);
    const legacyEvent: AdjudicationEvent = {
      id: 'e1',
      targetType: 'issue',
      targetKey: legacyFingerprintIssue({ ruleId: 'LINK_BROKEN', pageKey: 'a', blockKey: null, line: 3, evidence: 'nowhere' }),
      decision: 'mute',
      actor: 'local-user',
      note: '',
      evidenceSnapshotHash: legacySnapshot,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    // 升级过渡：旧事件的指纹与快照都含行号，同一行号下仍能抑制。
    expect(isIssueSuppressed(draftFor('a', 3), [legacyEvent])).toBe(true);

    const issue = draftFor('a', 5);
    const freshEvent: AdjudicationEvent = { ...legacyEvent, targetKey: issue.fingerprint, evidenceSnapshotHash: evidenceSnapshotHash(['LINK_BROKEN', 'a', '', 'nowhere']) };
    // 新公式的快照不含行号：行号漂移后人工裁决依然生效。
    expect(isIssueSuppressed(draftFor('a', 900), [freshEvent])).toBe(true);
  });
});

describe('页面被删除后其遗留问题自动收敛', () => {
  it('磁盘上已不存在的页面，open 的 lint 问题被标记 resolved', async () => {
    const root = await makeRoot();
    await writeFile(join(root, 'wiki', 'a.md'), '# A\n\n[坏链](nowhere.md)\n');
    const store = makeStore(root);
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });

    await runLintSuite({ config, store, baseDir: root });
    expect((await store.listIssues({ status: 'open' })).length).toBeGreaterThan(0);

    // 用户删掉了页面（wiki 里不再有 a.md）。
    await rm(join(root, 'wiki', 'a.md'));
    const after = await runLintSuite({ config, store, baseDir: root });
    expect(after.resolved).toBeGreaterThan(0);
    expect(await store.listIssues({ status: 'open' })).toEqual([]);
  });
});

describe('链接解析——父级相对路径与百分号编码', () => {
  it('深层页面里的 ../sibling/b.md 指向 docs/sibling/b，不是断链', () => {
    const known = new Set(['docs/sub/a', 'docs/sibling/b']);
    const issues = runLintOnPage({ pageKey: 'docs/sub/a', pageText: '# A\n\n[x](../sibling/b.md)\n', knownPageKeys: known });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toEqual([]);
  });

  it('wiki 语法 [[../sibling/b]] 同样解析为父级相对', () => {
    const known = new Set(['docs/sub/a', 'docs/sibling/b']);
    const issues = runLintOnPage({ pageKey: 'docs/sub/a', pageText: '# A\n\n参见 [[../sibling/b]]。\n', knownPageKeys: known });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toEqual([]);
  });

  it('带空格的页面名用 %20 编码后不算断链', () => {
    const known = new Set(['my page']);
    const issues = runLintOnPage({ pageKey: 'index', pageText: '# I\n\n[p](my%20page.md)\n', knownPageKeys: known });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN')).toEqual([]);
  });

  it('越出 Wiki 根目录的 ../ 仍按断链处理', () => {
    const known = new Set(['a']);
    const issues = runLintOnPage({ pageKey: 'a', pageText: '# A\n\n[x](../outside/b.md)\n', knownPageKeys: known });
    expect(issues.filter((issue) => issue.ruleId === 'LINK_BROKEN').length).toBe(1);
  });
});

describe('计划页面路径边界', () => {
  it('拒绝绝对 pagePath，即使 path.join 会把它重新拼回 Wiki 内', async () => {
    const root = await makeRoot();
    await writeFile(join(root, 'wiki', 'a.md'), '# A\n');
    await writeFile(join(root, 'outside.md'), '# 不应读取\n');
    const store = makeStore(root);
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const planPage: PlanPage = {
      pageKey: 'a', pagePath: join(root, 'outside.md'), action: 'update',
      pageHashBefore: null, nextPageText: null, claims: [], sourcePaths: [], blocks: [],
    };

    await expect(runLintSuite({ config, store, baseDir: root, planPages: [planPage] }))
      .rejects.toThrow('页面路径指向 Wiki 外');
  });

  it('拒绝使用 ../ 逃出 Wiki 的 pagePath', async () => {
    const root = await makeRoot();
    await writeFile(join(root, 'wiki', 'a.md'), '# A\n');
    const store = makeStore(root);
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const planPage: PlanPage = {
      pageKey: 'a', pagePath: '../outside.md', action: 'update',
      pageHashBefore: null, nextPageText: null, claims: [], sourcePaths: [], blocks: [],
    };

    await expect(runLintSuite({ config, store, baseDir: root, planPages: [planPage] }))
      .rejects.toThrow('页面路径指向 Wiki 外');
  });
});

describe('带计划运行时，缺少基线不重复报', () => {
  it('plan 已把区块判为 unknown_baseline 时，引擎不再另报一条同义告警', async () => {
    const root = await makeRoot();
    await writeFile(
      join(root, 'wiki', 'a.md'),
      '# A\n\n<!-- wiki:auto:start key=summary -->\n摘要\n<!-- wiki:auto:end key=summary -->\n',
    );
    const store = makeStore(root);
    const config = parseConfig({ sources: 'sources', wiki: 'wiki' });
    const pageText = '# A\n\n<!-- wiki:auto:start key=summary -->\n摘要\n<!-- wiki:auto:end key=summary -->\n';
    const planPage: PlanPage = {
      pageKey: 'a',
      pagePath: 'a.md',
      action: 'update',
      pageHashBefore: null,
      nextPageText: pageText,
      claims: [],
      sourcePaths: ['s.md'],
      blocks: [
        {
          blockKey: 'summary',
          action: 'unknown_baseline',
          currentHash: null,
          baselineHash: null,
          nextHash: 'x',
          diff: { added: 0, removed: 0, unchanged: 0, identical: true, rows: [] },
        },
      ],
    };
    await runLintSuite({ config, store, baseDir: root, planPages: [planPage] });
    const issues = await store.listIssues({ status: 'open' });
    expect(issues.filter((issue) => issue.ruleId === 'BLOCK_BASELINE_MISSING')).toHaveLength(1);
  });
});
