import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LintWikiConfig } from '../config/schema.js';
import { parseBlocks } from '../markdown/block.js';
import { parseFrontmatter } from '../markdown/frontmatter.js';
import { extractLinks } from '../markdown/links.js';
import { LintWikiError } from '../errors/codes.js';
import { scanMarkdown, sha256 } from '../markdown/scan.js';
import { resolvePageKey } from '../mapping/page-key.js';
import { assertUniquePageKeys } from '../mapping/wiki-files.js';
import { isRealPathWithin } from '../fs/path-guard.js';
import { renderEntries, renderPageSkeleton, renderSummary } from '../page/render.js';
import type { StorePort } from '../ports/store.js';
import { extractEntries } from '../synth/local-deterministic.js';
import { foldClaimDecisions, readClaimDecisions, renderAcceptedClaim } from '../adjudication/claims.js';
import { parseAdjudicationsDetailed } from '../adjudication/jsonl.js';
import { estimateCost } from './cost.js';
import { diffLines } from './diff.js';
import { classifyBlock, type BlockVerdict } from './three-way.js';
import type { CompilePlan, PlanBlock, PlanPage } from './types.js';

/**
 * 编译器版本，参与 plan 的 inputsHash。
 * 生成逻辑有实质变化时必须升版：否则旧 plan 仍认为输入未变，
 * 会把旧算法生成的页面当成当前结果。
 * s3：多区块单遍拼接、条目保留链接结构。
 */
export const COMPILER_VERSION = '0.3.0-s3';

const BLOCK_SUPPORT: Record<string, 'summary' | 'entries'> = { summary: 'summary', entries: 'entries' };

export interface BuildPlanOptions {
  config: LintWikiConfig;
  store: StorePort;
  baseDir?: string;
  now?: () => Date;
}

async function readIfExists(path: string, parent?: string): Promise<string | undefined> {
  if (parent !== undefined && !isRealPathWithin(parent, path)) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '页面路径指向 Wiki 外。', details: { path } });
  }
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
  adjudicationsHash?: string;
}): string {
  return sha256(
    JSON.stringify({
      compiler: COMPILER_VERSION,
      config: configFingerprint(input.config, input.baseDir),
      sources: Object.entries(input.sourceHashes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      adjudications: input.adjudicationsHash ?? null,
    }),
  );
}

/** 所有裁决都可能影响渲染或问题抑制，计划快照必须覆盖完整有效历史。 */
export async function adjudicationsHash(baseDir: string): Promise<string> {
  const path = join(baseDir, '.lintwiki', 'adjudications.jsonl');
  let content = '';
  try {
    content = await readFile(path, 'utf8');
  } catch (error) {
    if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 'ENOENT') {
      throw new LintWikiError('IO_ERROR', {
        detailMessage: '无法读取裁决历史，请检查 .lintwiki/adjudications.jsonl 的类型与权限。',
        cause: error,
      });
    }
  }
  const parsed = parseAdjudicationsDetailed(content);
  if (parsed.invalidLines.length > 0) {
    throw new LintWikiError('IO_ERROR', { detailMessage: '裁决历史存在损坏行，请修复或恢复备份后重试。' });
  }
  return sha256(JSON.stringify(parsed.events));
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
    throw new LintWikiError('CONFIG_INVALID', {
      details: { blockKeys: config.blockKeys, supported: ['summary', 'entries'] },
    });
  }

  const scanned = await scanMarkdown(sourcesDir, { ignore: config.ignore });
  assertUniquePageKeys(await listWikiFiles(wikiDir).then((paths) => paths.map((path) => ({ path }))));
  const { decisions, hash: decisionsHash } = await readClaimDecisionsSafe(baseDir);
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
    const currentPageText = currentPage ? await readIfExists(join(wikiDir, currentPage.path), wikiDir) : undefined;
    const mapped = resolvePageKey({ relativePath: file.path, frontmatter: parseFrontmatter(await readFile(join(sourcesDir, file.path), 'utf8')).data, config });
    const remapped = known !== undefined && ('pageKey' in mapped
      ? known.pageKey !== null && known.pageKey !== mapped.pageKey
      : known.pageKey !== null);
    const acceptedChanged = acceptedClaims.some((claim) => !currentPageText?.includes(claim.text));
    // 「已入库但从未生成过页面」也要算变化：
    // repairIndex 会给尚无对应页面的来源也写 pageKey，若只看 contentHash，
    // 预览会判「无变化」，页面永远生成不出来（doctor --recover 后、分批导入时都会碰到）。
    const neverGenerated = known !== undefined && known.pageKey !== null && currentPage === undefined;
    const changed =
      known === undefined || known.contentHash !== file.contentHash || needsSynthesis || acceptedChanged || neverGenerated || remapped;
    if (!changed) continue;
    changedSources.push({
      path: file.path,
      kind: known === undefined || known.pageKey === null || neverGenerated ? 'added' : 'modified',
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

  // 先为全部来源解析映射：多个来源可以映射到同一个页面（frontmatter/explicit）。
  // 如果逐来源顺序生成页面，后一个会覆盖前一个，造成静默丢内容且二次预览显示「无变更」。
  type EnrichedSource = { path: string; raw: string; mapping: ReturnType<typeof resolvePageKey> };
  const enriched: EnrichedSource[] = [];
  for (const file of scanned) {
    const sourcePath = join(sourcesDir, file.path);
    if (!isRealPathWithin(sourcesDir, sourcePath)) {
      throw new LintWikiError('CONFIG_INVALID', { detailMessage: '来源路径指向工作区外。', details: { path: file.path } });
    }
    const raw = await readFile(sourcePath, 'utf8');
    const mapping = resolvePageKey({ relativePath: file.path, frontmatter: parseFrontmatter(raw).data, config });
    enriched.push({ path: file.path, raw, mapping });
  }

  // 映射失败的来源：沿用原语义，只对「有变化」的记录跳过原因。
  for (const item of enriched) {
    if (!changedPaths.has(item.path) || !('failure' in item.mapping)) continue;
    skipped.push({
      path: item.path,
      reason: item.mapping.failure === 'INVALID_PAGE_KEY' ? 'invalid_page_key' : 'unmapped',
    });
  }

  // 按 pageKey 分组；组内任一来源有变化，就需要用「全组成员」重新生成页面内容。
  const byPageKey = new Map<string, EnrichedSource[]>();
  for (const item of enriched) {
    if (!('pageKey' in item.mapping)) continue;
    const list = byPageKey.get(item.mapping.pageKey) ?? [];
    list.push(item);
    byPageKey.set(item.mapping.pageKey, list);
  }

  // 大小写碰撞（与 pageKey 完全相同不同）：Windows / macOS 默认不敏感，
  // `Foo.md` 与 `foo.md` 是同一个文件。两个页面依次写入会静默覆盖，
  // 且 repairIndex 只会重建磁盘上实际存在的那个名字，另一个变成孤儿。
  // 处理：保留排序靠前的一个，其余来源标为 skipped（可预测、不丢内容也不覆盖）。
  const caseGroups = new Map<string, string[]>();
  for (const pageKey of byPageKey.keys()) {
    const folded = pageKey.toLowerCase();
    const list = caseGroups.get(folded) ?? [];
    list.push(pageKey);
    caseGroups.set(folded, list);
  }
  const collidedKeys = new Set<string>();
  for (const [, keys] of caseGroups) {
    if (keys.length < 2) continue;
    const sorted = [...keys].sort();
    const kept = sorted[0]!;
    const dropped = sorted.slice(1);
    for (const key of dropped) {
      collidedKeys.add(key);
      const members = byPageKey.get(key) ?? [];
      for (const member of members) {
        if (!changedPaths.has(member.path)) continue;
        skipped.push({ path: member.path, reason: 'page_key_collision' });
      }
    }
    warnings.push(
      `页面标识 ${[...dropped, kept].join('、')} 只差大小写，在 Windows/macOS 上会写到同一个文件；` +
        `本次只生成「${kept}」，其余来源已跳过。请改用不同的大小写或不同的 wiki_page。`,
    );
  }
  for (const key of collidedKeys) byPageKey.delete(key);

  // directory 策略下 pageKey 完全由文件名派生：两个不同来源落到同一 key
  // 必然是碰撞（大小写归并、特殊字符归一、超长截断），它们会被静默合并进同一页面。
  // frontmatter / explicit 策略下同 key 是用户显式意图，不告警。
  if (config.pageMapping.strategy === 'directory') {
    for (const [pageKey, members] of byPageKey) {
      if (members.length < 2) continue;
      warnings.push(
        `来源 ${members.map((member) => member.path).join('、')} 的 pageKey 都归并为「${pageKey}」，会合并进同一页面；` +
          '如需分开，请改用 frontmatter 指定 wiki_page 或重命名文件。',
      );
    }
  }

  // 先筛出「本批需要处理」的页面，再按单批上限截断。
  // maxPagesPerBatch 以前只存在于配置里、产品代码零引用，用户改它没有任何效果；
  // 首次导入上百个文件时一次性生成，远端 provider 下会变成不可中断的长任务。
  const pendingPages = [...byPageKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([pageKey, members]) => ({
      pageKey,
      members: members.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    }))
    .filter((entry) => entry.members.some((member) => changedPaths.has(member.path)));

  const batchLimit = config.batch.maxPagesPerBatch;
  const batchPages = pendingPages.slice(0, batchLimit);
  const deferredPages = pendingPages.slice(batchLimit);
  if (deferredPages.length > 0) {
    warnings.push(
      `本次只处理前 ${batchLimit} 个页面，还有 ${deferredPages.length} 个页面待生成。` +
        '应用变更后再次预览会继续处理；也可以调大 .lintwiki/config.json 里的 batch.maxPagesPerBatch。',
    );
  }

  for (const { pageKey, members } of batchPages) {
    const changedMembers = members.filter((member) => changedPaths.has(member.path));
    if (changedMembers.length === 0) continue;

    inputChars += changedMembers.reduce((total, member) => total + member.raw.length, 0);
    if (members.length > 1) {
      warnings.push(`${pageKey} 由 ${members.length} 个来源合并生成：${members.map((member) => member.path).join('、')}。`);
    }

    const extractions = members.map((member) => ({
      member,
      extraction: extractEntries(
        { relativePath: member.path, raw: member.raw },
        { maxEntries: config.extraction.maxEntriesPerSource, maxEntryLength: config.extraction.maxEntryLength },
      ),
    }));
    for (const { member, extraction } of extractions) {
      if (extraction.truncated && changedPaths.has(member.path)) {
        // 说清上限与怎么调：否则用户看到「已截断」也不知道丢了多少、能不能改。
        warnings.push(
          `${member.path} 的条目超过上限 ${config.extraction.maxEntriesPerSource} 条，只导入了前 ${config.extraction.maxEntriesPerSource} 条。` +
            '如需全部导入，可在 .lintwiki/config.json 里调大 extraction.maxEntriesPerSource。',
        );
      }
    }

    const nextByKey: Record<string, string> = {
      summary: extractions
        .map(({ member, extraction }) => renderSummary(member.path, extraction.entries.length))
        .join(''),
      entries: extractions
        .map(({ member, extraction }) => renderEntries(member.path, extraction.entries))
        .join(''),
    };

    // 已接受但抽取不到的候选，逐来源补在条目末尾（与单来源逻辑一致）。
    // 这些条目也要进 claims 数组：apply 阶段 B 会用 replace 写索引，
    // 只渲染进页面而不入 claims，会被 upsertClaims 从索引里删掉。
    const appended: string[] = [];
    const appendedClaims: Array<{ text: string; sourcePath: string; startLine: number; endLine: number }> = [];
    for (const { member, extraction } of extractions) {
      const acceptedClaims = acceptedForSource(member.path);
      if (acceptedClaims.length === 0) continue;
      const existing = new Set(extraction.entries.map((entry) => `${member.path}:${entry.text}`));
      const extra = acceptedClaims.filter((claim) => !existing.has(`${claim.sourcePath}:${claim.text}`));
      if (extra.length === 0) continue;
      appended.push(extra.map((claim) => renderAcceptedClaim(claim)).join(''));
      for (const claim of extra) {
        appendedClaims.push({
          text: claim.text,
          sourcePath: claim.sourcePath,
          startLine: claim.startLine,
          endLine: claim.endLine,
        });
      }
    }
    // 来源删除后，已应用到本页的人工裁决不能因重建而静默丢失。
    // 原路径和行号仍用于审计，文字明确提示文件已不可现场复核。
    const pageTextBeforeAppend = await readIfExists(join(wikiDir, `${pageKey}.md`), wikiDir);
    const currentAccepted = new Set(extractions.flatMap(({ member }) =>
      acceptedForSource(member.path).map((claim) => claim.claimKey)));
    const missingAccepted = decisions.accepted.filter((accepted) =>
      !currentAccepted.has(accepted.claimKey) && !scannedPaths.has(accepted.sourcePath) &&
      // 来源映射删除后，已应用到本页的人工裁决是唯一可靠的页面归属证据。
      pageTextBeforeAppend?.includes(`${accepted.text}（来源：\`${accepted.sourcePath}:${accepted.startLine}\` · 已接受）`));
    for (const claim of missingAccepted) {
      appended.push(`- ${claim.text}（来源：\`${claim.sourcePath}:${claim.startLine}\` · 已接受 · 来源已移除）\n`);
      appendedClaims.push({
        text: claim.text, sourcePath: claim.sourcePath,
        startLine: claim.startLine, endLine: claim.endLine,
      });
    }
    if (missingAccepted.length > 0) {
      warnings.push(`${pageKey} 保留了来源已移除的人工接受结论；对应原文已无法现场复核。`);
    }
    if (appended.length > 0) nextByKey.entries = `${nextByKey.entries ?? ''}${appended.join('')}`;

    const claims = [
      ...extractions.flatMap(({ member, extraction }) =>
        extraction.entries.map((entry) => ({
          text: entry.text,
          sourcePath: member.path,
          startLine: entry.line,
          endLine: entry.line,
        })),
      ),
      ...appendedClaims,
    ];
    const sourcePaths = members.map((member) => member.path);
    const title = extractions[0]?.extraction.title ?? '未命名页面';
    const pagePath = `${pageKey}.md`;
    const pageText = await readIfExists(join(wikiDir, pagePath), wikiDir);

    if (pageText === undefined) {
      pages.push({
        pageKey,
        pagePath,
        action: 'create',
        pageHashBefore: null,
        nextPageText: renderPageSkeleton({ title, summary: nextByKey.summary ?? '', entries: nextByKey.entries ?? '' }),
        claims,
        sourcePaths,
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
        pageKey,
        pagePath,
        action: 'skipped',
        reason: 'malformed',
        pageHashBefore: sha256(pageText),
        nextPageText: null,
        claims: [],
        sourcePaths,
        blocks: [],
      });
      for (const member of members) skipped.push({ path: member.path, reason: 'block_malformed' });
      continue;
    }

    const missingBlock = config.blockKeys.find((key) => !parsed.blocks.some((block) => block.key === key));
    if (missingBlock) {
      pages.push({
        pageKey,
        pagePath,
        action: 'skipped',
        reason: 'not_managed',
        pageHashBefore: sha256(pageText),
        nextPageText: null,
        claims: [],
        sourcePaths,
        blocks: [],
      });
      for (const member of members) skipped.push({ path: member.path, reason: 'not_managed' });
      continue;
    }

    const knownBlocks = await store.listBlocks(pageKey);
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
      // 一次遍历拼接：偏移量都取自原始 pageText，按起点升序输出。
      // 旧实现逐个块用「原偏移」切片，第一个块长度一变，后续块就切到错位置，
      // 会把内容首字符与标记前缀截掉（页面静默写坏）。
      const writes = blocks
        .filter((block) => block.action === 'write')
        .map((block) => ({
          span: parsed.blocks.find((item) => item.key === block.blockKey),
          content: nextByKey[block.blockKey] ?? '',
        }))
        .filter((item): item is { span: NonNullable<typeof item.span>; content: string } => item.span !== undefined)
        .sort((a, b) => a.span.contentStart - b.span.contentStart);

      let candidate = '';
      let cursor = 0;
      for (const write of writes) {
        candidate += pageText.slice(cursor, write.span.contentStart) + write.content;
        cursor = write.span.contentEnd;
      }
      nextPageText = candidate + pageText.slice(cursor);
    }

    pages.push({
      pageKey,
      pagePath,
      action,
      ...(blockedReason ? { reason: blockedReason } : {}),
      pageHashBefore: sha256(pageText),
      nextPageText,
      claims,
      sourcePaths,
      blocks,
    });
    if (blockedReason) {
      for (const member of members) skipped.push({ path: member.path, reason: blockedReason });
    }
  }

  const sourceHashes: Record<string, string> = {};
  for (const file of scanned) sourceHashes[file.path] = file.contentHash;

  const inputsHash = computeInputsHash({ config, baseDir, sourceHashes, adjudicationsHash: decisionsHash });

  // 影响范围：直接受影响的页面 + 一层入链页面（只计入检查范围，不改内容）。
  const wikiFiles = await listWikiFiles(wikiDir);
  const inbound = new Set<string>();
  const directKeys = new Set(pages.filter((page) => page.action !== 'skipped').map((page) => page.pageKey));
  if (directKeys.size > 0) {
    for (const wikiFile of wikiFiles) {
      const text = await readIfExists(join(wikiDir, wikiFile), wikiDir);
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
  let content = '';
  try {
    content = await readFile(join(baseDir, '.lintwiki', 'adjudications.jsonl'), 'utf8');
    const parsed = parseAdjudicationsDetailed(content);
    if (parsed.invalidLines.length > 0) throw new Error(`裁决历史第 ${parsed.invalidLines.join('、')} 行损坏。`);
    return { decisions: foldClaimDecisions(parsed.events), hash: sha256(JSON.stringify(parsed.events)) };
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return { decisions: readClaimDecisions(content), hash: sha256('[]') };
    }
    throw new LintWikiError('DB_ERROR', {
      detailMessage: '无法读取裁决历史，请检查 .lintwiki/adjudications.jsonl 的类型与权限。',
      cause: error,
    });
  }
}
