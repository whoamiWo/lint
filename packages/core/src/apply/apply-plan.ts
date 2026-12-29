import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LintWikiConfig } from '../config/schema.js';
import { LintWikiError } from '../errors/codes.js';
import { runLintSuite } from '../lint/run-suite.js';
import type { ClaimRecord, BlockSnapshot } from '../ports/store.js';
import { parseBlocks } from '../markdown/block.js';
import { scanMarkdown, sha256 } from '../markdown/scan.js';
import { CompilePlanSchema, type CompilePlan, type PlanPage } from '../plan/types.js';
import { computeInputsHash, adjudicationsHash } from '../plan/build-plan.js';
import type { StorePort } from '../ports/store.js';
import { createJournal, markCompleted, markFailed, markFileWritten } from '../recovery/journal.js';
import { repairIndex } from '../recovery/repair-index.js';
import { writeFileWithinRoot } from '../fs/atomic-write.js';
import { isWithinPath, isRealPathWithin } from '../fs/path-guard.js';

function safePagePath(wikiDir: string, page: PlanPage): string {
  const target = join(wikiDir, page.pagePath);
  if (page.pagePath !== `${page.pageKey}.md` || !isWithinPath(wikiDir, target) || !isRealPathWithin(wikiDir, target)) {
    throw new LintWikiError('PLAN_STALE', {
      details: { planPage: page.pageKey, reason: '页面路径不是合法、受控的 Wiki 页面路径。' },
    });
  }
  return target;
}

export interface ApplyPlanOptions {
  config: LintWikiConfig;
  store: StorePort;
  planId: string;
  baseDir?: string;
  now?: () => Date;
  /** 仅应用用户勾选的页面（须属于计划内可写页面）；未勾选页面不写入也不推进来源哈希。 */
  pageKeys?: string[];
}

export interface ApplyPartialFailure {
  stage: 'index' | 'lint' | 'finalize';
  message: string;
}

export interface ApplyPlanResult {
  planId: string;
  /** recovery journal 的 runId；未写文件时为 null。 */
  runId: string | null;
  writtenFiles: string[];
  skippedPages: { pageKey: string; reason: string }[];
  issues: { created: number; reopened: number; resolved: number };
  indexUpdated: boolean;
  lintUpdated: boolean;
  recoveryStatus: 'completed' | 'failed_recoverable';
  requiresDoctor: boolean;
  partialFailure?: ApplyPartialFailure;
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined;
    throw new LintWikiError('IO_ERROR', { cause: error, details: { path } });
  }
}

async function writeFileAtomic(wikiDir: string, target: string, content: string): Promise<void> {
  await writeFileWithinRoot(wikiDir, target, content);
}

function pageNeedsWrite(page: PlanPage): boolean {
  return page.nextPageText !== null && (page.action === 'create' || page.action === 'update');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '未知错误';
}

/**
 * 应用已审查的计划，分三段执行：
 *   A 写入文件   —— 失败即抛错（journal 记录 failed_recoverable）
 *   B 更新索引   —— 失败降级为 partialFailure(stage=index)
 *   C 全库 Lint  —— 失败降级为 partialFailure(stage=lint)
 * 这样"文件已写入但索引未完成"是可见状态，而不是伪装成整体失败。
 */
export async function applyPlan(options: ApplyPlanOptions): Promise<ApplyPlanResult> {
  const { config, store, planId } = options;
  const baseDir = options.baseDir ?? process.cwd();
  const clock = options.now ?? (() => new Date());
  const sourcesDir = resolve(baseDir, config.sources);
  const wikiDir = resolve(baseDir, config.wiki);

  // 运行历史：用户需要知道「上次应用是什么时候、成了没有」。
  // 之前只有 scan 写 runs 表，apply 完全不记，导致 /api/runs 几乎永远为空。
  const runId = randomUUID();
  await store.startRun({
    id: runId,
    mode: 'apply',
    startedAt: clock().toISOString(),
    finishedAt: null,
    status: 'running',
    summary: { planId },
  });
  const finishRun = (status: 'success' | 'failed', summary: Record<string, unknown>) =>
    store.finishRun(runId, status, summary).catch(() => undefined);

  try {
    return await runApplyPlan({ config, store, planId, baseDir, clock, sourcesDir, wikiDir, finishRun, ...(options.pageKeys ? { pageKeys: options.pageKeys } : {}) });
  } catch (error) {
    await finishRun('failed', { planId, message: messageOf(error) });
    throw error;
  }
}

interface RunApplyPlanInput {
  config: LintWikiConfig;
  store: StorePort;
  planId: string;
  baseDir: string;
  clock: () => Date;
  sourcesDir: string;
  wikiDir: string;
  finishRun: (status: 'success' | 'failed', summary: Record<string, unknown>) => Promise<void>;
  pageKeys?: string[];
}

async function runApplyPlan(input: RunApplyPlanInput): Promise<ApplyPlanResult> {
  const { config, store, planId, baseDir, clock, sourcesDir, wikiDir, finishRun, pageKeys } = input;
  const selected = pageKeys ? new Set(pageKeys) : null;
  const isSelected = (page: PlanPage) => pageNeedsWrite(page) && (selected === null || selected.has(page.pageKey));

  const persisted = await store.getPlan(planId);
  if (!persisted) throw new LintWikiError('NOT_FOUND', { details: { planId } });
  if (persisted.status === 'applied' || persisted.status === 'applying') throw new LintWikiError('PLAN_ALREADY_APPLIED', { details: { planId } });
  if (persisted.status === 'stale') {
    throw new LintWikiError('PLAN_STALE', { details: { planId, reason: '这个计划已经失效。' } });
  }

  if (!(await store.claimPlan(planId))) {
    throw new LintWikiError('PLAN_ALREADY_APPLIED', { details: { planId, reason: '计划已被另一个应用请求占用。' } });
  }

  let plan: CompilePlan;
  try {
    plan = CompilePlanSchema.parse(JSON.parse(persisted.json) as unknown);
  } catch (error) {
    // claimPlan 已把状态置为 applying；损坏计划只能回到可重建的待审状态。
    await store.updatePlanStatus(planId, 'planned');
    throw new LintWikiError('PLAN_STALE', { cause: error, details: { planId, reason: '计划内容无法解析。' } });
  }

  // ---- 阶段 0：TOCTOU 校验（失败零写入） ----
  const scanned = await scanMarkdown(sourcesDir, { ignore: config.ignore });
  const currentHashes: Record<string, string> = {};
  for (const file of scanned) currentHashes[file.path] = file.contentHash;
  const currentInputsHash = computeInputsHash({
    config, baseDir, sourceHashes: currentHashes, adjudicationsHash: await adjudicationsHash(baseDir),
  });

  if (currentInputsHash !== plan.inputsHash) {
    await store.updatePlanStatus(planId, 'stale');
    const changed = new Set([...Object.keys(currentHashes), ...Object.keys(plan.sourceHashes)]);
    const drift = [...changed].filter((path) => currentHashes[path] !== plan.sourceHashes[path]).sort();
    throw new LintWikiError('PLAN_STALE', { details: { planId, files: drift } });
  }

  if (selected) {
    const known = new Set(plan.pages.filter((page) => pageNeedsWrite(page)).map((page) => page.pageKey));
    const invalid = [...selected].filter((key) => !known.has(key));
    if (invalid.length > 0 || selected.size === 0) {
      await store.updatePlanStatus(planId, 'planned');
      throw new LintWikiError('CONFIG_INVALID', { details: { field: 'pageKeys', invalid } });
    }
  }

  const pageDrift: string[] = [];
  for (const page of plan.pages) {
    if (page.action === 'source_removed' || !isSelected(page)) continue;
    const current = await readIfExists(safePagePath(wikiDir, page));
    const currentHash = current === undefined ? null : sha256(current);
    if (currentHash !== page.pageHashBefore) pageDrift.push(page.pagePath);
  }
  if (pageDrift.length > 0) {
    await store.updatePlanStatus(planId, 'stale');
    throw new LintWikiError('PLAN_STALE', { details: { planId, files: pageDrift.sort() } });
  }

  // 阶段 A 前再次扫描：阶段 0 的哈希校验和文件写入之间存在真实 TOCTOU 窗口。
  const latestSources = await scanMarkdown(sourcesDir, { ignore: config.ignore });
  const latestHashes = Object.fromEntries(latestSources.map((file) => [file.path, file.contentHash]));
  const latestInputsHash = computeInputsHash({
    config, baseDir, sourceHashes: latestHashes, adjudicationsHash: await adjudicationsHash(baseDir),
  });
  if (latestInputsHash !== plan.inputsHash) {
    await store.updatePlanStatus(planId, 'stale');
    throw new LintWikiError('PLAN_STALE', { details: { planId, reason: '来源或裁决在应用前发生变化。' } });
  }

  // ---- 阶段 A：写入文件 ----
  const writtenFiles: string[] = [];
  const skippedPages: ApplyPlanResult['skippedPages'] = [];
  const writablePages = plan.pages.filter((page) => isSelected(page) && page.nextPageText !== null);
  const journalRunId = randomUUID();

  if (writablePages.length > 0) {
    await createJournal(baseDir, {
      runId: journalRunId,
      planId,
      startedAt: clock().toISOString(),
      files: writablePages.map((page) => ({
        path: page.pagePath,
        beforeHash: page.pageHashBefore,
        afterHash: sha256(page.nextPageText ?? ''),
      })),
    });
  }

  try {
    for (const page of plan.pages) {
      if (page.action === 'skipped' || page.action === 'conflict' || page.action === 'source_removed') {
        skippedPages.push({ pageKey: page.pageKey, reason: page.reason ?? page.action });
        continue;
      }
      if (pageNeedsWrite(page) && !isSelected(page)) {
        skippedPages.push({ pageKey: page.pageKey, reason: '本次未勾选，保留待下次预览' });
        continue;
      }
      if (!pageNeedsWrite(page)) continue;
      if (page.nextPageText === null) continue;

      await writeFileAtomic(wikiDir, safePagePath(wikiDir, page), page.nextPageText);
      writtenFiles.push(page.pagePath);
      if (writablePages.length > 0) await markFileWritten(baseDir, journalRunId, page.pagePath);
    }
  } catch (error) {
    if (writablePages.length > 0) {
      await markFailed(baseDir, journalRunId, messageOf(error)).catch(() => undefined);
    }
    throw error;
  }

  // ---- 阶段 B：更新索引 ----
  let indexUpdated = true;
  let partialFailure: ApplyPartialFailure | undefined;

  try {
    // 先从磁盘补齐派生索引。这样即使 index.sqlite 被删除，
    // 一次 preview + apply 也能恢复 pages、blocks 和 FTS；已有 provenance/claims 会保留。
    const beforeRepair = new Map(await Promise.all(
      plan.pages.flatMap((page) => page.sourcePaths).map(async (path) => [path, await store.getSource(path)] as const),
    ));
    // repairIndex 会按磁盘上的页面内容重写 blocks。对冲突页来说，磁盘内容正是
    // 用户手改后的版本，直接写回等于把「没人确认过的修改」变成基线，下一次来源
    // 变化就会静默覆盖它。所以先快照，repair 之后再还原。
    const conflictPages = plan.pages.filter(
      (page) => page.action === 'conflict' || (page.action === 'skipped' && page.reason === 'conflict'),
    );
    const beforeBlocks = new Map<string, BlockSnapshot[]>(
      await Promise.all(conflictPages.map(async (page) => [page.pageKey, await store.listBlocks(page.pageKey)] as const)),
    );
    // claims 同理：repairIndex 会按磁盘 entries 重建候选结论，手改时贴进来的
    // 「（来源：x.md:9）」也会被当成真实结论，进而参与冲突分组。
    const beforeClaims = new Map<string, ClaimRecord[]>(
      await Promise.all(conflictPages.map(async (page) => [page.pageKey, await store.listClaims(page.pageKey)] as const)),
    );
    await repairIndex({ config, store, baseDir });
    for (const [pageKey, blocks] of beforeBlocks) {
      await store.reconcileBlocks?.(pageKey, blocks.map((block) => block.blockKey));
      for (const block of blocks) await store.upsertBlock(block);
    }
    for (const [pageKey, claims] of beforeClaims) {
      const byBlock = new Map<string, ClaimRecord[]>();
      for (const claim of claims) byBlock.set(claim.blockKey, [...(byBlock.get(claim.blockKey) ?? []), claim]);
      // entries 是 repairIndex 唯一重建的区块；即使还原为空也要 replace，
      // 否则手改时贴进来的伪条目会留在索引里。
      for (const blockKey of new Set(['entries', ...byBlock.keys()])) {
        await store.upsertClaims(pageKey, blockKey, byBlock.get(blockKey) ?? [], { replace: true });
      }
    }
    // 还原来源哈希：冲突/skipped 页按原有逻辑恢复（防止手改被误判已同步）；
    // 额外只对「本次未勾选的可写页」恢复旧哈希（或删除新来源记录），保证下次预览仍列出。
    const deferredPages = plan.pages.filter(
      (page) => page.action === 'conflict' || (page.action === 'skipped' && page.reason === 'conflict')
        || (selected !== null && pageNeedsWrite(page) && !isSelected(page)),
    );
    for (const page of deferredPages) {
      for (const sourcePath of page.sourcePaths) {
        const previous = beforeRepair.get(sourcePath);
        if (previous) await store.upsertSource(previous);
        else await store.deleteSource(sourcePath);
      }
    }
    for (const change of plan.changedSources.filter((item) => item.kind === 'deleted')) {
      await store.deleteSource(change.path);
    }
    for (const page of plan.pages) {
      if (!writtenFiles.includes(page.pagePath)) continue;
      for (const sourcePath of page.sourcePaths) {
        const hash = currentHashes[sourcePath];
        if (!hash) continue;
        const existing = await store.getSource(sourcePath);
        const file = scanned.find((item) => item.path === sourcePath);
        await store.upsertSource({
          path: sourcePath,
          contentHash: hash,
          size: file?.size ?? existing?.size ?? 0,
          mtimeMs: file?.mtimeMs ?? existing?.mtimeMs ?? 0,
          title: existing?.title ?? null,
          pageKey: page.pageKey,
        });
      }
      if (!writablePages.includes(page)) continue; // S7.147：仅实际写入的页面进入索引更新。
      if (page.nextPageText === null) continue;
      await store.upsertPage({
        pageKey: page.pageKey,
        path: page.pagePath,
        contentHash: sha256(page.nextPageText),
        updatedAt: clock().toISOString(),
      });
      const parsed = parseBlocks(page.nextPageText);
      for (const span of parsed.blocks) {
        const content = page.nextPageText.slice(span.contentStart, span.contentEnd);
        await store.upsertBlock({ pageKey: page.pageKey, blockKey: span.key, contentHash: sha256(content) });
        await store.upsertProvenance({
          pageKey: page.pageKey,
          blockKey: span.key,
          provider: config.providers.default,
          model: config.providers.model ?? null,
          promptVersion: 's1-local-deterministic',
          inputHash: computeInputsHash({
            config, baseDir, sourceHashes: currentHashes, adjudicationsHash: await adjudicationsHash(baseDir),
          }),
          inputTokens: Math.ceil((page.nextPageText.length) / 2),
          outputTokens: content.length,
          estimatedCostUsd: 0,
          generatedAt: clock().toISOString(),
        });
      }
      const claims: ClaimRecord[] = page.claims.map((claim) => ({
        claimKey: sha256(`${page.pageKey}\\0entries\\0${claim.sourcePath}\\0${claim.startLine}\\0${claim.text}`),
        pageKey: page.pageKey,
        blockKey: 'entries',
        text: claim.text,
        sourcePath: claim.sourcePath,
        startLine: claim.startLine,
        endLine: claim.endLine,
        provider: config.providers.default,
        sourceHash: currentHashes[claim.sourcePath] ?? '',
        confidence: config.providers.default === 'local-deterministic' ? 1 : null,
        createdAt: clock().toISOString(),
        // 页面 entries 由条目文本渲染，没有三元组语义，不参与冲突分组。
        subject: '',
        predicate: '',
        object: '',
      }));
      // entries 区块以页面内容为准收敛；条目被删或改文字时同步删除旧记录。
      await store.upsertClaims(page.pageKey, 'entries', claims, { replace: true });
      for (const sourcePath of page.sourcePaths) {
        const hash = currentHashes[sourcePath];
        if (!hash) continue;
        const existing = await store.getSource(sourcePath);
        const file = scanned.find((item) => item.path === sourcePath);
        await store.upsertSource({
          path: sourcePath,
          contentHash: hash,
          size: file?.size ?? existing?.size ?? 0,
          mtimeMs: file?.mtimeMs ?? existing?.mtimeMs ?? 0,
          title: existing?.title ?? null,
          pageKey: page.pageKey,
        });
      }
    }
    // FTS 是可重建派生索引；阶段 B 成功后同步所有当前 Wiki 页面。
    const indexedPages = await store.listPages();
    for (const indexedPage of indexedPages) {
      const indexedText = await readIfExists(join(wikiDir, indexedPage.path));
      if (indexedText !== undefined) await store.indexPageText(indexedPage.pageKey, indexedPage.path, indexedText);
    }
  } catch (error) {
    indexUpdated = false;
    partialFailure = { stage: 'index', message: messageOf(error) };
    if (writablePages.length > 0) {
      await markFailed(baseDir, journalRunId, `索引阶段失败：${messageOf(error)}`).catch(() => undefined);
    }
  }

  // ---- 阶段 C：全库 Lint ----
  let lintUpdated = false;
  let issues = { created: 0, reopened: 0, resolved: 0 };
  if (indexUpdated) {
    try {
      const result = await runLintSuite({
        config,
        store,
        baseDir,
        now: clock,
        planPages: plan.pages,
      });
      issues = { created: result.created, reopened: result.reopened, resolved: result.resolved };
      lintUpdated = true;
    } catch (error) {
      partialFailure = { stage: 'lint', message: messageOf(error) };
    }
  }

  if (partialFailure) {
    await finishRun('failed', {
      planId,
      writtenFiles: writtenFiles.length,
      stage: partialFailure.stage,
      message: partialFailure.message,
    });
    return {
      planId,
      runId: writablePages.length > 0 ? journalRunId : null,
      writtenFiles,
      skippedPages,
      issues,
      indexUpdated,
      lintUpdated,
      recoveryStatus: 'failed_recoverable',
      requiresDoctor: true,
      partialFailure,
    };
  }

  // 计划状态必须先于 journal 终态提交，否则第二步失败会留下
  // “计划仍 planned、恢复却 completed”的不可收敛状态。
  try {
    await store.updatePlanStatus(planId, 'applied');
    if (writablePages.length > 0) await markCompleted(baseDir, journalRunId);
  } catch (error) {
    partialFailure = { stage: 'finalize', message: messageOf(error) };
    if (writablePages.length > 0) {
      await markFailed(baseDir, journalRunId, `收口阶段失败：${messageOf(error)}`).catch(() => undefined);
    }
    await finishRun('failed', { planId, writtenFiles: writtenFiles.length, stage: 'finalize', message: messageOf(error) });
    return {
      planId,
      runId: writablePages.length > 0 ? journalRunId : null,
      writtenFiles,
      skippedPages,
      issues,
      indexUpdated,
      lintUpdated,
      recoveryStatus: 'failed_recoverable',
      requiresDoctor: true,
      partialFailure,
    };
  }

  await finishRun('success', {
    planId,
    writtenFiles: writtenFiles.length,
    files: writtenFiles,
    skippedPages: skippedPages.length,
    issuesCreated: issues.created,
  });

  return {
    planId,
    runId: writablePages.length > 0 ? journalRunId : null,
    writtenFiles,
    skippedPages,
    issues,
    indexUpdated: true,
    lintUpdated: true,
    recoveryStatus: 'completed',
    requiresDoctor: false,
  };
}
