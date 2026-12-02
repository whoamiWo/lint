import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../src/config/schema';
import { buildPlan } from '../src/plan/build-plan';
import { applyPlan } from '../src/apply/apply-plan';
import { SqliteStore } from '@lintwiki/storage/store';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
    ),
  );
});

describe('已接受候选的索引保真', () => {
  it('apply 后，追加进页面的已接受 claim 仍留在 claims 索引里', async () => {
    // 回归：build-plan 会把「已接受但不在本轮抽取里」的 claim 追加渲染进页面，
    // 但 plan.claims 不含它；apply 阶段 upsertClaims(replace) 把 repairIndex 刚恢复
    // 的这条 claim 又删掉 —— /api/claims 里凭空消失，无法再次裁决。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-claims-append-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(
      join(root, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    await writeFile(join(root, 'sources', 'a.md'), '# A\n\n## 要点\n- 使用 Redis 缓存。\n');
    await writeFile(
      join(root, '.lintwiki', 'adjudications.jsonl'),
      `${JSON.stringify({
        id: 'e1',
        targetType: 'claim',
        targetKey: 'cand-1',
        decision: 'accept',
        actor: 'local-user',
        note: '',
        evidenceSnapshotHash: 'a.md:20:20',
        createdAt: '2026-01-01T00:00:00.000Z',
        payload: { text: '候选条目没句号', sourcePath: 'a.md', startLine: 20, endLine: 20, provider: 'local-deterministic' },
      })}\n`,
    );

    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: plan.id, baseDir: root });

    // 不再跑 repairIndex：apply 结束时索引就必须与页面一致。
    const texts = (await store.listClaims('a')).map((claim) => claim.text);
    expect(texts).toContain('候选条目没句号');
    await store.close();
  });
});
