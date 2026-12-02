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

describe('来源路径含 ] 时的 claimKey 稳定', () => {
  it('repairIndex 反解析出的来源路径与写入时一致', async () => {
    // 回归：renderEntries 会把路径里的 ] 转义成 \]，而 repairIndex 的正则
    // 捕获的是转义后的文本，claimKey = sha256(…sourcePath…) 两侧不一致，
    // 重建索引后「已接受」翻回「待裁决」。
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-path-escape-'));
    directories.push(root);
    await mkdir(join(root, '.lintwiki'), { recursive: true });
    await mkdir(join(root, 'sources'), { recursive: true });
    await mkdir(join(root, 'wiki'), { recursive: true });
    await writeFile(
      join(root, '.lintwiki', 'config.json'),
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
    );
    await writeFile(join(root, 'sources', 'a]b.md'), '# A\n\n## 要点\n- 一条要点。\n');

    const config = parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });
    const store = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    const plan = await buildPlan({ config, store, baseDir: root });
    await applyPlan({ config, store, planId: plan.id, baseDir: root });
    await store.close();

    const reopened = new SqliteStore({ filename: join(root, '.lintwiki', 'index.sqlite') });
    await repairIndex({ config, store: reopened, baseDir: root });
    const claims = await reopened.listClaims('ab');
    expect(claims.length).toBeGreaterThan(0);
    expect(claims.every((claim) => claim.sourcePath === 'a]b.md')).toBe(true);
    await reopened.close();
  });
});
