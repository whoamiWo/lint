import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWorkspace, initializeWorkspace } from '../src/workspace';
import { handleApi } from '../src/routes';

describe('裁决日志读取失败（S7.46）', () => {
  it('不可读日志不能被当成没有裁决历史', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s746-adjudication-'));
    try {
      const workspace = await openWorkspace(root);
      try {
        await initializeWorkspace(workspace, { sources: 'sources', wiki: 'wiki' });
        // 目录代替 JSONL：Windows/POSIX 都不能把它读成合法历史。
        await mkdir(join(root, '.lintwiki', 'adjudications.jsonl'));
        const result = await handleApi(workspace, { method: 'GET', path: '/api/claims', body: {} }).catch((error) => ({
          status: 500,
          body: { code: typeof error === 'object' && error !== null && 'code' in error ? error.code : 'UNKNOWN' },
        }));
        expect(result.status).toBe(500);
        expect(result.body).toMatchObject({ code: 'DB_ERROR' });
      } finally {
        await workspace.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
