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
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it('损坏行会阻止 CLI 把不完整历史当成完整历史', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-s746-cli-corrupt-'));
    try {
      await mkdir(join(root, '.lintwiki'), { recursive: true });
      await writeFile(join(root, '.lintwiki', 'adjudications.jsonl'), '{broken\n');
      let error = '';
      const code = await runAsync(['claims', 'list', '--json'], { out: () => {}, err: (text) => { error += text; } }, root);
      expect(code).toBe(2);
      expect(error).toContain('第 1 行');
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
