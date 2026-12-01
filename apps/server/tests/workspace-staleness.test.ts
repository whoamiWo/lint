import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer } from '../src/index';

const TOKEN = 'test-token';
const directories: string[] = [];
const open: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })),
  );
});

describe('工作区状态不陈旧', () => {
  it('外部创建 config.json 后，已运行的实例不再报「尚未初始化」', async () => {
    // 回归：needsInit 在 openWorkspace 时固化在内存里。
    // 用户双击两次 LintWiki.cmd 时，第二个实例启动时还没有 config，
    // 之后第一个实例初始化完成，第二个实例却永远停在「需要初始化」：
    // 界面点向导 → 「工作区已经初始化过」，用户被困在死循环。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-stale-'));
    directories.push(root);
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });

    const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
    open.push(instance.close);

    const before = await fetch(`${instance.url}/api/status`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(((await before.json()) as { needsInit: boolean }).needsInit).toBe(true);

    // 模拟另一个实例完成初始化：只写 config.json，不通知这个实例。
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await writeFile(
      join(root, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );

    const after = await fetch(`${instance.url}/api/status`, { headers: { authorization: `Bearer ${TOKEN}` } });
    const body = (await after.json()) as { needsInit: boolean };
    expect(body.needsInit).toBe(false);

    // 数据接口也应恢复可用，而不是继续拒绝。
    const pages = await fetch(`${instance.url}/api/pages`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(pages.status).toBe(200);
  });

  it('config.json 写坏时保持原状态，不因解析失败而崩溃', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-stale-bad-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });

    const instance = await startServer({ port: 0, token: TOKEN, workspace: root });
    open.push(instance.close);

    // 先正常初始化（此时 needsInit=false）。
    await writeFile(
      join(root, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    const first = await fetch(`${instance.url}/api/status`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(((await first.json()) as { needsInit: boolean }).needsInit).toBe(false);

    // 配置被改坏：请求应成功返回（不能 500），并继续报配置有误。
    await writeFile(join(root, '.lintwiki', 'config.json'), '{ 不是合法 JSON');
    const broken = await fetch(`${instance.url}/api/status`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(broken.status).toBe(200);
  });
});
