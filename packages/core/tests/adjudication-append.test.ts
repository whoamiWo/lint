import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { appendAdjudicationToFile } from '@lintwiki/core/adjudication/append';
import { parseAdjudications } from '@lintwiki/core/adjudication/jsonl';
import type { AdjudicationEvent } from '@lintwiki/core/adjudication/types';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)));
});

function event(index: number): AdjudicationEvent {
  return {
    id: `event-${index}`,
    targetType: 'issue',
    targetKey: `fingerprint-${index}`,
    decision: 'mute',
    actor: 'test',
    note: '',
    evidenceSnapshotHash: `hash-${index}`,
    createdAt: new Date(2026, 0, 1, 0, 0, index).toISOString(),
  };
}

describe('JSONL 原子追加', () => {
  it('相同事件 ID 幂等重试，不重复写入', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-append-'));
    directories.push(root);
    const path = join(root, 'adjudications.jsonl');
    await appendAdjudicationToFile(path, event(1));
    await appendAdjudicationToFile(path, event(1));
    expect(parseAdjudications(await readFile(path, 'utf8'))).toHaveLength(1);
  });

  it('同 ID 不同内容拒绝覆盖，不伪装幂等成功', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-append-'));
    directories.push(root);
    const path = join(root, 'adjudications.jsonl');
    await appendAdjudicationToFile(path, event(1));
    await expect(appendAdjudicationToFile(path, { ...event(1), note: 'changed' })).rejects.toThrow('内容冲突');
    expect(parseAdjudications(await readFile(path, 'utf8'))).toHaveLength(1);
  });

  it('并发追加 50 条事件不丢失、不覆盖', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lintwiki-append-'));
    directories.push(root);
    const path = join(root, 'adjudications.jsonl');

    await Promise.all(Array.from({ length: 50 }, (_, index) => appendAdjudicationToFile(path, event(index))));

    const parsed = parseAdjudications(await readFile(path, 'utf8'));
    expect(parsed).toHaveLength(50);
    expect(new Set(parsed.map((item) => item.id)).size).toBe(50);
  });
});
