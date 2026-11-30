import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LintWikiConfig } from '../config/schema.js';
import { parseBlocks } from '../markdown/block.js';
import { parseFrontmatter } from '../markdown/frontmatter.js';
import { extractLinks } from '../markdown/links.js';
import { scanMarkdown, sha256 } from '../markdown/scan.js';
import { resolvePageKey } from '../mapping/page-key.js';
import { renderEntries, renderPageSkeleton, renderSummary } from '../page/render.js';
import type { StorePort } from '../ports/store.js';
import { extractEntries } from '../synth/local-deterministic.js';
import { readClaimDecisions, renderAcceptedClaim } from '../adjudication/claims.js';
import { estimateCost } from './cost.js';
import { diffLines } from './diff.js';
import { classifyBlock, type BlockVerdict } from './three-way.js';
import type { CompilePlan, PlanBlock, PlanPage } from './types.js';

export const COMPILER_VERSION = '0.2.0-s2';

const BLOCK_SUPPORT: Record<string, 'summary' | 'entries'> = { summary: 'summary', entries: 'entries' };

export interface BuildPlanOptions {
  config: LintWikiConfig;
  store: StorePort;
  baseDir?: string;
  now?: () => Date;
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function listWikiFiles(wikiDir: string): Promise<string[]> {
  try {
    return (await scanMarkdown(wikiDir)).map((file) => file.path);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}

export function configFingerprint(config: LintWikiConfig, baseDir: string): string {
  return sha256(
    JSON.stringify({
      sources: resolve(baseDir, config.sources),
      wiki: resolve(baseDir, config.wiki),
      ignore: [...config.ignore].sort(),
      blockKeys: [...config.blockKeys].sort(),
      pageMapping: config.pageMapping,
      provider: config.providers.default,
      model: config.providers.model ?? null,
      baseUrl: config.providers.baseUrl ?? null,
    }),
  );
}

export function computeInputsHash(input: {
  config: LintWikiConfig;
  baseDir: string;
  sourceHashes: Record<string, string>;
}): string {
  return sha256(
    JSON.stringify({
      compiler: COMPILER_VERSION,
      config: configFingerprint(input.config, input.baseDir),
      sources: Object.entries(input.sourceHashes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    }),
  );
}

function blockVerdict(input: { baselineHash?: string; currentHash?: string; nextHash: string }): BlockVerdict {
  if (input.currentHash === undefined) return 'missing';
  return classifyBlock({
    baseline: input.baselineHash,
    current: input.currentHash,
    next: input.nextHash,
  });
}

function pageActionOf(verdicts: readonly BlockVerdict[], hadPage: boolean): PlanPage['action'] {
  if (!hadPage) return 'create';
  if (verdicts.some((verdict) => verdict === 'conflict')) return 'conflict';
  if (verdicts.some((verdict) => verdict === 'write')) return 'update';
  if (verdicts.every((verdict) => verdict === 'noop')) return 'noop';
  return 'skipped';
}

/**
 * 构建增量预览。
 * 硬约束：不写 Markdown、不写基线与页面索引、不调用模型、不发网络请求。
 * 唯一副作用是把计划快照写入 plans 表，供 S3 apply 与 UI 使用。
 */
export async function buildPlan(options: BuildPlanOptions): Promise<CompilePlan> {
  const { config, store } = options;
  const baseDir = options.baseDir ?? process.cwd();
  const clock = options.now ?? (() => new Date());
  const sourcesDir = resolve(baseDir, config.sources);
  const wikiDir = resolve(baseDir, config.wiki);

  const unsupportedBlock = config.blockKeys.find((key) => BLOCK_SUPPORT[key] === undefined);
  if (unsupportedBlock) {
    throw new Error(`暂不支持的区块 key：${unsupportedBlock}（S2 仅支持 summary 与 entries）。`);
  }

  const scanned = await scanMarkdown(sourcesDir, { ignore: config.ignore });
  const decisions = await readClaimDecisionsSafe(baseDir);
  const acceptedForSource = (sourcePath: string) =>
    decisions.accepted.filter((claim) => claim.sourcePath === sourcePath);
  const knownSources = await store.listSources();
  const knownByPath = new Map(knownSources.map((source) => [source.path, source]));
  const scannedPaths = new Set(scanned.map((file) => file.path));

  const changedSources: CompilePlan['changedSources'] = [];
  const pages: PlanPage[] = [];
  const skipped: CompilePlan['skipped'] = [];
  const warnings: string[] = [];
  let inputChars = 0;

  for (const file of scanned) {
    const known = knownByPath.get(file.path);
    const needsSynthesis = known !== undefined && known.pageKey === null;
    const acceptedClaims = acceptedForSource(file.path);
    const currentPage = known?.pageKey ? await store.getPage(known.pageKey) : undefined;
    const currentPageText = currentPage ? await readIfExists(join(wikiDir, currentPage.path)) : undefined;
    const acceptedChanged = acceptedClaims.some((claim) => !currentPageText?.includes(claim.text));
    const changed = known === undefined || known.contentHash !== file.contentHash || needsSynthesis || acceptedChanged;
    if (!changed) continue;
    changedSources.push({
      path: file.path,
      kind: known === undefined || known.pageKey === null ? 'added' : 'modified',
    });
  }

  for (const known of knownSources) {
    if (!scannedPaths.has(known.path)) {
      changedSources.push({ path: known.path, kind: 'deleted' });
      if (known.pageKey) {
        const page = await store.getPage(known.pageKey);
        pages.push({
          pageKey: known.pageKey,
          pagePath: page?.path ?? `${known.pageKey}.md`,
          action: 'source_removed',
          reason: 'source_deleted_page_preserved',
          pageHashBefore: null,
          nextPageText: null,
          claims: [],
          sourcePaths: [known.path],
          blocks: [],
        });
        warnings.push(`${known.path} 已删除；保留 Wiki 页面 ${known.pageKey}，不会自动删除内容。`);
      }
    }
  }

  const changedPaths = new Set(changedSources.map((change) => change.path));

  for (const file of scanned) {
    if (!changedPaths.has(file.path)) continue;
    const raw = await readFile(join(sourcesDir, file.path), 'utf8');
    inputChars += raw.length;

    const frontmatter = parseFrontmatter(raw);
    const mapping = resolvePageKey({ relativePath: file.path, frontmatter: frontmatter.data, config });
    if ('failure' in mapping) {
      skipped.push({ path: file.path, reason: mapping.failure === 'INVALID_PAGE_KEY' ? 'invalid_page_key' : 'unmapped' });
      continue;
    }

    const extraction = extractEntries({ relativePath: file.path, raw });
    if (extraction.truncated) warnings.push(`${file.path} 的条目超过上限，已截断。`);

    const nextByKey: Record<string, string> = {
      summary: renderSummary(file.path, extraction.entries.length),
      entries: renderEntries(file.path, extraction.entries),
    };
    const acceptedClaims = acceptedForSource(file.path);
    if (acceptedClaims.length > 0) {
      const existing = new Set(
        extraction.entries.map((entry) => `${file.path}:${entry.line}:${entry.text}`),
      );
      const extra = acceptedClaims
        .filter((claim) => !existing.has(`${claim.sourcePath}:${claim.startLine}:${claim.text}`))
        .map((claim) => renderAcceptedClaim(claim))
        .join('');
      if (extra.length > 0) nextByKey.entries = `${nextByKey.entries ?? ''}${extra}`;
    }

    const pagePath = `${mapping.pageKey}.md`;
    const pageText = await readIfExists(join(wikiDir, pagePath));

    if (pageText === undefined) {
      pages.push({
        pageKey: mapping.pageKey,
        pagePath,
        action: 'create',
        pageHashBefore: null,
        nextPageText: renderPageSkeleton({ title: extraction.title, summary: nextByKey.summary ?? '', entries: nextByKey.entries ?? '' }),
        claims: extraction.entries.map((entry) => ({ text: entry.text, sourcePath: file.path, startLine: entry.line, endLine: entry.line })),
        sourcePaths: [file.path],
        blocks: config.blockKeys.map((blockKey) => {
          const nextContent = nextByKey[blockKey] ?? '';
          return {
            blockKey,
            action: 'create' as const,
            currentHash: null,
            baselineHash: null,
            nextHash: sha256(nextContent),
            diff: diffLines('', nextContent),
          };
        }),
      });
      continue;
    }

    const parsed = parseBlocks(pageText);
    if (parsed.errors.length > 0) {
      pages.push({
        pageKey: mapping.pageKey,
        pagePath,
        action: 'skipped',
        reason: 'malformed',
        pageHashBefore: sha256(pageText),
        nextPageText: null,
        claims: [],
        sourcePaths: [file.path],
        blocks: [],
      });
      skipped.push({ path: file.path, reason: 'block_malformed' });
      continue;
    }

    const missingBlock = config.blockKeys.find((key) => !parsed.blocks.some((block) => block.key === key));
    if (missingBlock) {
      pages.push({
        pageKey: mapping.pageKey,
        pagePath,
        action: 'skipped',
        reason: 'not_managed',
        pageHashBefore: sha256(pageText),
        nextPageText: null,
        claims: [],
        sourcePaths: [file.path],
        blocks: [],
      });
      skipped.push({ path: file.path, reason: 'not_managed' });
      continue;
    }

    const knownBlocks = await store.listBlocks(mapping.pageKey);
    const baselineByKey = new Map(knownBlocks.map((block) => [block.blockKey, block.contentHash]));

    const blocks: PlanBlock[] = config.blockKeys.map((blockKey) => {
      const span = parsed.blocks.find((block) => block.key === blockKey);
      const currentContent = span ? pageText.slice(span.contentStart, span.contentEnd) : '';
      const currentHash = span ? sha256(currentContent) : undefined;
      const nextContent = nextByKey[blockKey] ?? '';
      const verdict = blockVerdict({
        baselineHash: baselineByKey.get(blockKey),
        currentHash,
        nextHash: sha256(nextContent),
      });
      return {
        blockKey,
        action: verdict === 'malformed' ? 'malformed' : verdict,
        currentHash: currentHash ?? null,
        baselineHash: baselineByKey.get(blockKey) ?? null,
        nextHash: sha256(nextContent),
        diff: diffLines(currentContent, nextContent),
      };
    });

    const action = pageActionOf(blocks.map((block) => block.action as BlockVerdict), true);
    const blockedReason =
      action === 'skipped'
        ? blocks.some((block) => block.action === 'unknown_baseline')
          ? 'unknown_baseline'
          : 'conflict'
        : undefined;

    let nextPageText: string | null = null;
    if (action === 'update' || action === 'noop') {
      let candidate = pageText;
      for (const block of blocks) {
        if (block.action !== 'write') continue;
        const span = parsed.blocks.find((item) => item.key === block.blockKey);
        if (!span) continue;
        const nextContent = nextByKey[block.blockKey] ?? '';
        candidate = candidate.slice(0, span.contentStart) + nextContent + candidate.slice(span.contentEnd);
      }
      nextPageText = candidate;
    }

    pages.push({
      pageKey: mapping.pageKey,
      pagePath,
      action,
      ...(blockedReason ? { reason: blockedReason } : {}),
      pageHashBefore: sha256(pageText),
      nextPageText,
      claims: extraction.entries.map((entry) => ({ text: entry.text, sourcePath: file.path, startLine: entry.line, endLine: entry.line })),
      sourcePaths: [file.path],
      blocks,
    });
    if (blockedReason) skipped.push({ path: file.path, reason: blockedReason });
  }

  const sourceHashes: Record<string, string> = {};
  for (const file of scanned) sourceHashes[file.path] = file.contentHash;

  const inputsHash = computeInputsHash({ config, baseDir, sourceHashes });

  // 影响范围：直接受影响的页面 + 一层入链页面（只计入检查范围，不改内容）。
  const wikiFiles = await listWikiFiles(wikiDir);
  const inbound = new Set<string>();
  const directKeys = new Set(pages.filter((page) => page.action !== 'skipped').map((page) => page.pageKey));
  if (directKeys.size > 0) {
    for (const wikiFile of wikiFiles) {
      const text = await readIfExists(join(wikiDir, wikiFile));
      if (text === undefined) continue;
      const links = extractLinks(text);
      if (links.some((link) => directKeys.has(link.target))) {
        inbound.add(wikiFile.replace(/\.md$/i, ''));
      }
    }
  }
  const checkedPageKeys = [...new Set([...directKeys, ...inbound])].sort();
  const checkedSet = new Set(checkedPageKeys);
  // 只统计"磁盘上实际存在但未检查"的页面；待新建页面不应导致未检查数虚高。
  const uncheckedPages = wikiFiles.filter((file) => !checkedSet.has(file.replace(/\.md$/i, ''))).length;

  const estimate = estimateCost({
    provider: config.providers.default,
    inputChars,
    confirmAboveTokens: config.batch.confirmAboveTokens,
  });

  const plan: CompilePlan = {
    version: 1,
    id: randomUUID(),
    createdAt: clock().toISOString(),
    inputsHash,
    compilerVersion: COMPILER_VERSION,
    provider: config.providers.default,
    scanned: scanned.length,
    sourceHashes,
    changedSources,
    pages,
    skipped,
    estimate: {
      inputChars,
      estimatedTokens: estimate.estimatedTokens,
      estimatedCostUsd: estimate.estimatedCostUsd,
      requiresConfirmation: config.providers.default === 'local-deterministic' ? false : estimate.requiresConfirmation,
    },
    scope: { checkedPages: checkedPageKeys.length, uncheckedPages, checkedPageKeys },
    warnings,
  };

  await store.savePlan({
    id: plan.id,
    createdAt: plan.createdAt,
    inputsHash: plan.inputsHash,
    status: 'planned',
    json: JSON.stringify(plan),
  });

  return plan;
}

async function readClaimDecisionsSafe(baseDir: string) {
  try {
    const content = await readFile(join(baseDir, '.lintwiki', 'adjudications.jsonl'), 'utf8');
    return readClaimDecisions(content);
  } catch {
    return { accepted: [], rejectedKeys: new Set<string>() };
  }
}
