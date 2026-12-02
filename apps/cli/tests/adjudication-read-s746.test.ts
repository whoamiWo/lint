import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAsync } from '../src/index';

describe('CLI 裁决历史 IO 失败（S7.46）', () => {
  it('不能静默把不可读日志当成空历史', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s746-cli-'));
    try {
      await mkdir(join(root, '.lintwiki', 'adjudications.jsonl'), { recursive: true });
      let error = '';
      const code = await runAsync(['claims', 'list', '--json'], { out: () => {}, err: (text) => { error += text; } }, root);
      expect(code).toBe(2);
      expect(error).toContain('裁决历史');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
