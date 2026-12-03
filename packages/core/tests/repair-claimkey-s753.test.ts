import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJournal } from '../src/recovery/journal';
describe('恢复 journal 结构（S7.53）', () => {
  it('缺字段的合法 JSON 不可恢复', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw53-')); await mkdir(join(root, '.lintwiki/recovery'), { recursive: true });
    await writeFile(join(root, '.lintwiki/recovery/run-r.json'), JSON.stringify({ runId: 'r', status: 'writing', files: [] }));
    expect((await readJournal(root, 'r')).kind).toBe('corrupt');
  });
});
