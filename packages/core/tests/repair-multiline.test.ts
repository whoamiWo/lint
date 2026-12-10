import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repairIndex } from '../src/recovery/repair-index';
import { parseConfig } from '../src/config/schema';
import { renderAcceptedClaim } from '../src/adjudication/claims';
import { sha256 } from '../src/markdown/scan';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))); });

it('多行已接受来源在删索引重建后保留原键和原文', async () => {
  const { root, rows, store } = await fixture();
  await repairIndex({ config: config(), store: store as never, baseDir: root });
  expect(rows).toContainEqual(expect.objectContaining({ claimKey: claimKey(), text: text(), endLine: 2 }));
});

it('裁决日志有损坏行时仍能恢复其他已接受结论', async () => {
  const { root, rows, store } = await fixture();
  await writeFile(join(root, '.lintwiki', 'adjudications.jsonl'), `${await readFile(join(root, '.lintwiki', 'adjudications.jsonl'), 'utf8')}损坏行\n`);
  await repairIndex({ config: config(), store: store as never, baseDir: root });
  expect(rows).toContainEqual(expect.objectContaining({ claimKey: claimKey(), text: text() }));
});

const sourcePath = () => 'source.md';
const text = () => '第一行\n第二行';
const claimKey = () => sha256(`page\0entries\0${sourcePath()}\0${1}\0${text()}`);
const config = () => parseConfig({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-multiline-recovery-'));
  roots.push(root);
  const event = { id: 'accepted', targetType: 'claim', targetKey: claimKey(), decision: 'accept', actor: 'test', note: '', evidenceSnapshotHash: '', createdAt: new Date().toISOString(), payload: { text: text(), sourcePath: sourcePath(), startLine: 1, endLine: 2 } };
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'adjudications.jsonl'), `${JSON.stringify(event)}\n`);
  await writeFile(join(root, 'sources', sourcePath()), `# 来源\n\n${text()}\n`);
  await writeFile(join(root, 'wiki', 'page.md'), `# 页面\n\n<!-- wiki:auto:start key=entries -->\n${renderAcceptedClaim({ ...event.payload, claimKey: claimKey(), acceptedAt: event.createdAt })}<!-- wiki:auto:end key=entries -->\n`);
  const rows: unknown[] = [];
  const store = {
    listSources: async () => [], listPages: async () => [], listClaims: async () => [], listAllClaims: async () => [],
    upsertSource: async () => undefined, deleteMissingSources: async () => 0,
    upsertPage: async () => undefined, upsertBlock: async () => undefined,
    upsertProvenance: async () => undefined, listProvenance: async () => [], upsertClaims: async (_key: string, _block: string, claims: unknown[]) => { rows.push(...claims); },
    rebuildSearchIndex: async () => undefined,
    transaction: async (work: () => Promise<void>) => work(),
  };
  return { root, rows, store };
}
