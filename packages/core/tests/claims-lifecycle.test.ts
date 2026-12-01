import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { repairIndex } from '../src/recovery/repair-index';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

async function workspace(entryText: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-claims-lifecycle-'));
  directories.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }));
  await writeFile(join(root, 'sources', 'a.md'), `# A\n\n## 要点\n${entryText}\n`);
  return root;
}

describe('claims 生命周期', () => {
  it('条目文本修改后，旧的 claim 不再滞留', async () => {
    // 回归：upsertClaims 只增不删，旧条目文本会一直出现在候选列表里。
    const root = await workspace('- 使用 Redis 缓存。\n');
    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    const first = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: first.id, baseDir: root });
    expect((await store.listClaims('a')).map((claim) => claim.text)).toEqual(['使用 Redis 缓存。']);

    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 使用内存缓存。\n');
    const second = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: second.id, baseDir: root });

    const texts = (await store.listClaims('a')).map((claim) => claim.text);
    expect(texts).toEqual(['使用内存缓存。']);
    await store.close();
  });

  it('条目清空后，claims 同步清空', async () => {
    // 回归：apply 只在 claims.length>0 时写库，entries 清空后旧 claim 残留。
    const root = await workspace('- 一条要点。\n');
    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    const first = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: first.id, baseDir: root });
    expect((await store.listClaims('a')).length).toBeGreaterThan(0);

    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 备注\n这不再是列表。\n');
    const second = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: second.id, baseDir: root });

    expect(await store.listClaims('a')).toEqual([]);
    await store.close();
  });

  it('重建索引时 entries claims 按页面内容收敛，persist 的候选不被误删', async () => {
    const root = await workspace('- 使用 Redis 缓存。\n');
    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });

    const first = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: first.id, baseDir: root });

    // 一条 persist 的候选（blockKey=claims）与一条不再出现在页面里的旧 entries 记录。
    await store.upsertClaims('a', 'claims', [{
      claimKey: 'candidate-1', pageKey: 'a', blockKey: 'claims', text: '候选结论',
      sourcePath: 'a.md', startLine: 4, endLine: 4, provider: 'local-deterministic',
      sourceHash: 'x', confidence: null, createdAt: new Date().toISOString(),
      subject: 's', predicate: 'p', object: 'o',
    }]);
    await store.upsertClaims('a', 'entries', [{
      claimKey: 'stale-1', pageKey: 'a', blockKey: 'entries', text: '已不存在的条目',
      sourcePath: 'a.md', startLine: 4, endLine: 4, provider: 'local-deterministic',
      sourceHash: 'x', confidence: null, createdAt: new Date().toISOString(),
      subject: '', predicate: '', object: '',
    }]);

    // 在同一个库上重建索引：entries 以页面为准收敛，候选区块保持不变。
    await repairIndex({ config, store, baseDir: root });

    const claims = await store.listClaims('a');
    expect(claims.some((claim) => claim.claimKey === 'candidate-1')).toBe(true);
    expect(claims.some((claim) => claim.claimKey === 'stale-1')).toBe(false);
    expect(claims.filter((claim) => claim.blockKey === 'entries').map((claim) => claim.text)).toEqual(['使用 Redis 缓存。']);
    await store.close();
  });
});
