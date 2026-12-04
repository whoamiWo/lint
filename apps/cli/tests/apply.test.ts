import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAsync } from '../src/index';
import { appendAdjudicationToFile } from '@lintwiki/core/adjudication/append';

const directories: string[] = [];

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-apply-cli-'));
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

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: { out: (text: string) => (stdout += text), err: (text: string) => (stderr += text) },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

describe('CLI apply / issues', () => {
  it('先预览再应用，写入成功且问题可查询', async () => {
    const root = await workspace();
    const preview = capture();
    expect(await runAsync(['preview'], preview.io, root)).toBe(0);

    const apply = capture();
    const applyCode = await runAsync(['apply'], apply.io, root);
    expect(apply.stdout()).toContain('已更新 1 个页面');
    expect(apply.stdout()).toContain('note.md');
    expect(await readFile(join(root, 'wiki', 'note.md'), 'utf8')).toContain('来源：`note.md:4`');
    expect([0, 1]).toContain(applyCode);

    const issues = capture();
    const issuesCode = await runAsync(['issues', '--json'], issues.io, root);
    expect([0, 1]).toContain(issuesCode);
    expect(Array.isArray(JSON.parse(issues.stdout()))).toBe(true);
  });

  it('没有预览就应用时给出可操作提示，不报错栈', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['apply'], output.io, root);

    expect(code).toBe(0);
    expect(output.stdout()).toContain('还没有可应用的变更');
    expect(output.stderr()).toBe('');
    expect(await readdir(join(root, 'wiki'))).toEqual([]);
  });

  it('预览后来源被改，apply 返回 stale 提示且零写入', async () => {
    const root = await workspace();
    await runAsync(['preview'], capture().io, root);
    await writeFile(join(root, 'sources', 'note.md'), '# Note\n\n## 要点\n- 改过的要点\n');

    const output = capture();
    const code = await runAsync(['apply'], output.io, root);

    expect(code).toBe(2);
    expect(output.stderr()).toContain('文件在预览之后又被修改过');
    expect(await readdir(join(root, 'wiki'))).toEqual([]);
  });

  it('预览后新增裁决会让计划失效且零写入', async () => {
    const root = await workspace();
    await runAsync(['preview'], capture().io, root);
    await appendAdjudicationToFile(join(root, '.lintwiki', 'adjudications.jsonl'), {
      id: 'e1', targetType: 'claim', targetKey: 'k', decision: 'accept', actor: 'tester', note: '',
      evidenceSnapshotHash: 'note.md:1:1', createdAt: '2026-01-01T00:00:00.000Z',
      payload: { text: '用户已接受的新结论', sourcePath: 'note.md', startLine: 1, endLine: 1, provider: 'local' },
    });

    const output = capture();
    const code = await runAsync(['apply'], output.io, root);
    expect(code).toBe(2);
    expect(output.stderr()).toContain('预览之后');
    expect(await readdir(join(root, 'wiki'))).toEqual([]);
  });

  it('重复应用同一计划被拒绝且提示重新预览', async () => {
    const root = await workspace();
    await runAsync(['preview'], capture().io, root);
    await runAsync(['apply'], capture().io, root);

    const output = capture();
    const code = await runAsync(['apply'], output.io, root);

    expect(code).toBe(2);
    expect(output.stderr()).toContain('已经应用过');
    expect(output.stderr()).toContain('重新预览');
  });

  it('issues 在无问题时给出明确结论而不是空输出', async () => {
    const root = await workspace();
    const output = capture();
    const code = await runAsync(['issues'], output.io, root);
    expect(code).toBe(0);
    expect(output.stdout()).toContain('没有发现任何问题');
  });
});
