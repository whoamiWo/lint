import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import type { LintWikiConfig } from '../config/schema.js';
import { parseFrontmatter } from '../markdown/frontmatter.js';
import { parseBlocks } from '../markdown/block.js';
import { scanMarkdown, sha256 } from '../markdown/scan.js';
import { splitLines } from '../markdown/lines.js';
import { parseSourceAnnotation } from '../markdown/source-ref.js';
import { resolvePageKey } from '../mapping/page-key.js';
import { assertUniquePageKeys, pageKeyFromMarkdownPath } from '../mapping/wiki-files.js';
import { isRealPathWithin } from '../fs/path-guard.js';
import { readClaimDecisions } from '../adjudication/claims.js';
import { LintWikiError } from '../errors/codes.js';
import type { StorePort } from '../ports/store.js';

export interface RepairIndexResult {
  sources: number;
  pages: number;
  blocks: number;
  deletedSources: number;
}

/**
 * 只读取 Markdown，重建 SQLite 派生索引；绝不写入 sources/wiki。
 */
export async function repairIndex(options: {
  config: LintWikiConfig;
  store: StorePort;
  baseDir?: string;
}): Promise<RepairIndexResult> {
  // 来源、页面与 FTS 必须作为同一个派生索引快照提交；单页失败不能留下半新索引。
  return options.store.transaction?.(() => repairIndexWithinTransaction(options)) ?? repairIndexWithinTransaction(options);
}

async function repairIndexWithinTransaction(options: {
  config: LintWikiConfig;
  store: StorePort;
  baseDir?: string;
}): Promise<RepairIndexResult> {
  const baseDir = options.baseDir ?? process.cwd();
  const sourcesDir = resolve(baseDir, options.config.sources);
  const wikiDir = resolve(baseDir, options.config.wiki);
  const scannedSources = await scanMarkdown(sourcesDir, { ignore: options.config.ignore });
  const existingSources = await options.store.listSources();
  const adjudicationText = await readFile(join(baseDir, '.lintwiki', 'adjudications.jsonl'), 'utf8').catch((error: { code?: string }) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const acceptedClaimsByKey = new Map<string, ReturnType<typeof readClaimDecisions>['accepted'][number]>();
  const decisionsBySource = new Map<string, ReturnType<typeof readClaimDecisions>['accepted']>();
  for (const claim of readClaimDecisions(adjudicationText).accepted) {
    const identity = `${claim.sourcePath}\0${claim.startLine}\0${claim.text.replace(/\s*\r?\n\s*/g, ' ')}`;
    // 与下方查询键保持一致：identity 即 sourcePath\0startLine\0折叠文本（此前误用 claimKey 前缀导致永不命中）。
    acceptedClaimsByKey.set(identity, claim);
    const candidates = decisionsBySource.get(identity) ?? [];
    candidates.push(claim);
    decisionsBySource.set(identity, candidates);
  }
  const seenSources = new Set<string>();
  let sources = 0;

  for (const file of scannedSources) {
    const sourcePath = join(sourcesDir, file.path);
    if (!isRealPathWithin(sourcesDir, sourcePath)) throw new LintWikiError('CONFIG_INVALID', { details: { path: file.path } });
    const raw = await readFile(sourcePath, 'utf8');
    const frontmatter = parseFrontmatter(raw);
    const mapping = resolvePageKey({
      relativePath: file.path,
      frontmatter: frontmatter.data,
      config: options.config,
    });
    const pageKey = 'pageKey' in mapping ? mapping.pageKey : null;
    const title = frontmatter.data.title ?? null;
    await options.store.upsertSource({
      path: file.path,
      contentHash: file.contentHash,
      size: file.size,
      mtimeMs: file.mtimeMs,
      title,
      pageKey,
    });
    seenSources.add(file.path);
    sources += 1;
  }
  for (const claim of await options.store.listAllClaims()) {
    if (claim.blockKey === 'claims' && !seenSources.has(claim.sourcePath)) {
      await options.store.replaceClaimsForSource?.(claim.pageKey, 'claims', claim.sourcePath, []);
      await options.store.deleteProvenanceBySource?.(claim.pageKey, 'claims', claim.sourcePath);
    }
  }
  // 来源可能在 claims 已为空或尚未登记 sources 时消失；按真实扫描集合统一收敛。
  await options.store.reconcileProvenanceSources?.([...seenSources]);

  let deletedSources = 0;
  for (const existing of existingSources) {
    if (seenSources.has(existing.path)) continue;
    await options.store.deleteSource(existing.path);
    deletedSources += 1;
  }

  const scannedPages = await scanMarkdown(wikiDir);
  assertUniquePageKeys(scannedPages);
  const existingPages = await options.store.listPages();
  let pages = 0;
  let blocks = 0;
  const collected: { pageKey: string; path: string; raw: string }[] = [];
  for (const file of scannedPages) {
    const pageKey = pageKeyFromMarkdownPath(file.path);
    const pagePath = join(wikiDir, file.path);
    if (!isRealPathWithin(wikiDir, pagePath)) throw new LintWikiError('CONFIG_INVALID', { details: { path: file.path } });
    const raw = await readFile(pagePath, 'utf8');
    collected.push({ pageKey, path: file.path, raw });
    const updatePage = async (): Promise<void> => {
    await options.store.upsertPage({
      pageKey,
      path: file.path,
      contentHash: file.contentHash,
      updatedAt: new Date().toISOString(),
    });
    pages += 1;

    const parsed = parseBlocks(raw);
    await options.store.reconcileBlocks?.(pageKey, parsed.blocks.map((span) => span.key));
    const existingProvenance = new Map(
      (await options.store.listProvenance(pageKey)).map((record) => [record.blockKey, record]),
    );
    // 重建必须保留既有结论的可信度：原值保留 provider/confidence/createdAt，
    // 否则每次 apply 后的 repairIndex 会把本地生成的 entries 全部打成「证据不足」。
    const existingClaims = new Map(
      (await options.store.listClaims(pageKey)).map((record) => [record.claimKey, record]),
    );
    for (const span of parsed.blocks) {
      const content = raw.slice(span.contentStart, span.contentEnd);
      await options.store.upsertBlock({ pageKey, blockKey: span.key, contentHash: sha256(content) });
      if (!existingProvenance.has(span.key)) {
        await options.store.upsertProvenance({
          pageKey,
          blockKey: span.key,
          provider: 'recovered-index',
          model: null,
          promptVersion: 'recovered-index',
          inputHash: file.contentHash,
          inputTokens: 0,
          outputTokens: content.length,
          estimatedCostUsd: 0,
          generatedAt: new Date().toISOString(),
        });
      }
      if (span.key === 'entries') {
        const claims = [];
        const rows = splitLines(content);
        for (let index = 0; index < rows.length; index += 1) {
          const row = rows[index] ?? '';
          // 已接受候选的行尾会带「· 已接受」标记，重建时同样要识别，
          // 否则删索引重建后这些条目从候选列表里消失。
          const parsed = parseSourceAnnotation(row);
          if (!parsed) continue;
          const { text, sourcePath, line } = parsed;
          const foldedText = text.replace(/\s*\r?\n\s*/g, ' ');
          const accepted = acceptedClaimsByKey.get(`${sourcePath}\0${line}\0${foldedText}`);
          const candidates = decisionsBySource.get(`${sourcePath}\0${line}\0${foldedText}`) ?? [];
          const legacy = !accepted && candidates.length === 1 ? candidates[0] : undefined;
          // 多行来源在页面中折叠为一行；裁决载荷保存原文与原始键，必须优先用它恢复。
          const restoredText = accepted?.text ?? legacy?.text ?? foldedText;
          const claimKey = accepted?.claimKey ?? legacy?.claimKey ?? sha256(`${pageKey}\\0entries\\0${sourcePath}\\0${line}\\0${foldedText}`);
          const foldedKey = sha256(`${pageKey}\\0entries\\0${sourcePath}\\0${line}\\0${foldedText}`);
          const previous = existingClaims.get(claimKey) ?? existingClaims.get(foldedKey);
          claims.push({
            claimKey,
            pageKey,
            blockKey: 'entries',
            text: restoredText,
            sourcePath,
            startLine: line,
            endLine: accepted?.endLine ?? legacy?.endLine ?? line,
            provider: previous?.provider ?? 'recovered-index',
            sourceHash: previous?.sourceHash ?? '',
            confidence: previous?.confidence ?? null,
            createdAt: previous?.createdAt ?? new Date().toISOString(),
            // 从文本恢复的行没有结构化三元组，标注为空以免误参与冲突分组。
            subject: '',
            predicate: '',
            object: '',
          });
        }
        // 页面是 entries 的真实来源：按磁盘内容收敛，旧条目记录一并清掉。
        await options.store.upsertClaims(pageKey, 'entries', claims, { replace: true });
      }
      blocks += 1;
    }
    };
    if (options.store.transaction) await options.store.transaction(updatePage);
    else await updatePage();
  }

  // 全文索引同理：可重建，但必须重建，否则恢复后搜索是空的。
  await options.store.rebuildSearchIndex(collected);

  // 与 sources 一样按磁盘收敛：页面被删除后 pages/blocks/claims/FTS 都要清，
  // 否则 /api/pages 永远列出幽灵页，点开却是 NOT_FOUND。
  const seenPages = new Set(collected.map((page) => page.pageKey));
  for (const existing of existingPages) {
    if (seenPages.has(existing.pageKey)) continue;
    await options.store.deletePage(existing.pageKey);
  }

  return { sources, pages, blocks, deletedSources };
}
