import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import { LINT_RULES } from '@lintwiki/core/lint/rules';
import { appendAdjudication } from '@lintwiki/core/adjudication/jsonl';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-low-evidence-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, 'wiki', 'a.md'), '# A\n\n<!-- wiki:auto:start key=entries -->\n<!-- wiki:auto:end key=entries -->\n');
  const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
  return { root, config };
}

function claimRecord(claimKey: string, confidence: number | null) {
  return {
    claimKey,
    pageKey: 'a',
    blockKey: 'claims',
    text: '缓存十分钟过期。',
    sourcePath: 'a.md',
    startLine: 4,
    endLine: 4,
    provider: 'openai',
    sourceHash: 'h',
    confidence,
    createdAt: new Date().toISOString(),
    subject: '缓存',
    predicate: '过期时间',
    object: '十分钟',
  };
}

describe('CLAIM_LOW_EVIDENCE', () => {
  it('confidence 为 null 时触发 info 级问题', async () => {
    const { root, config } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await store.upsertClaims('a', 'claims', [claimRecord('c-null', null)]);

    await runLintSuite({ config, store, baseDir: root });

    const issue = (await store.listIssues()).find((item) => item.ruleId === 'CLAIM_LOW_EVIDENCE');
    expect(issue).toBeDefined();
    expect(issue?.severity).toBe('info');
    expect(issue?.status).toBe('open');
    expect(issue?.sourcePath).toBe('a.md');
    expect(issue?.line).toBe(4);
    await store.close();
  });

  it('confidence 低于 0.5 时触发', async () => {
    const { root, config } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await store.upsertClaims('a', 'claims', [claimRecord('c-low', 0.3)]);

    await runLintSuite({ config, store, baseDir: root });

    expect((await store.listIssues()).some((item) => item.ruleId === 'CLAIM_LOW_EVIDENCE')).toBe(true);
    await store.close();
  });

  it('confidence 为 1 时不触发', async () => {
    const { root, config } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await store.upsertClaims('a', 'claims', [claimRecord('c-high', 1)]);

    await runLintSuite({ config, store, baseDir: root });

    expect((await store.listIssues()).some((item) => item.ruleId === 'CLAIM_LOW_EVIDENCE')).toBe(false);
    await store.close();
  });

  it('已驳回候选不再触发，已存在的告警会收敛', async () => {
    const { root, config } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await store.upsertClaims('a', 'claims', [claimRecord('c-rejected', 0.3)]);
    await runLintSuite({ config, store, baseDir: root });
    expect((await store.listIssues()).some((item) => item.ruleId === 'CLAIM_LOW_EVIDENCE')).toBe(true);
    await writeFile(join(root, '.lintwiki', 'adjudications.jsonl'), appendAdjudication('', {
      id: 'evt-reject', targetType: 'claim', targetKey: 'c-rejected', decision: 'reject',
      actor: 'test', note: '', evidenceSnapshotHash: 'snap', createdAt: '2026-01-01T00:00:00.000Z',
    }));
    await runLintSuite({ config, store, baseDir: root });
    expect((await store.listIssues()).find((item) => item.ruleId === 'CLAIM_LOW_EVIDENCE')?.status).toBe('resolved');
    await store.close();
  });

  it('置信度补全后自动 resolved', async () => {
    const { root, config } = await workspace();
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await store.upsertClaims('a', 'claims', [claimRecord('c-null', null)]);
    await runLintSuite({ config, store, baseDir: root });
    expect((await store.listIssues()).find((item) => item.ruleId === 'CLAIM_LOW_EVIDENCE')?.status).toBe('open');

    // 重新抽取后置信度补全，同 claimKey 覆盖旧记录
    await store.upsertClaims('a', 'claims', [claimRecord('c-null', 0.95)]);
    await runLintSuite({ config, store, baseDir: root });

    expect((await store.listIssues()).find((item) => item.ruleId === 'CLAIM_LOW_EVIDENCE')?.status).toBe('resolved');
    await store.close();
  });
});

describe('规则表一致性护栏', () => {
  it('规则表里每个 ruleId 都在 lint 触发模块中出现', async () => {
    const { readFile } = await import('node:fs/promises');
    const sources = await Promise.all([
      readFile(join(process.cwd(), 'packages/core/src/lint/engine.ts'), 'utf8'),
      readFile(join(process.cwd(), 'packages/core/src/lint/run-suite.ts'), 'utf8'),
    ]);
    const haystack = sources.join('\n');

    const missing = Object.keys(LINT_RULES).filter((ruleId) => !haystack.includes(`'${ruleId}'`));
    expect(missing).toEqual([]);
  });
});
