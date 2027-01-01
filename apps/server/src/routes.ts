import { appendAdjudicationToFile } from '@lintwiki/core/adjudication/append';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  APP_VERSION,
  ERROR_HTTP_STATUS,
  isWithinPath,
  isRealPathWithin,
  ERROR_MESSAGES,
  ERROR_HINTS,
  LintWikiError,
  toPublicError,
  parseBlocks,
  sha256,
  extractLinks,
  buildPlan,
  applyPlan,
} from '@lintwiki/core';
import {
  appendAdjudication,
  evidenceSnapshotHash,
  foldAdjudications,
  parseAdjudicationsDetailed,
} from '@lintwiki/core/adjudication/jsonl';
import { applyConflictDecision, foldClaimDecisions, isClaimRejected } from '@lintwiki/core/adjudication/claims';
import { claimKeyCandidates } from '@lintwiki/core/claims/normalize';
import { computeStoredConflicts } from '@lintwiki/core/claims/conflicts-db';
import { SCHEMA_VERSION } from '@lintwiki/storage';
import { buildMatchQuery } from '@lintwiki/core/search/tokenize';
import { buildFallbackOrQuery, buildPrefixMatchQuery, rankWithTitleBoost } from './search-enhance.js';
import { toHits } from '@lintwiki/core/search/search';
import type { AdjudicationDecision, AdjudicationRequest } from '@lintwiki/core/adjudication/types';
import type { BlockProvenanceRecord, LintIssueStatus } from '@lintwiki/core/ports/store';
import { openFailed, readSourceSnippet, resolveOpenTarget, openAtLine, type OpenTarget } from './open.js';
import { captureUndoSnapshot, discardUndoSnapshot, finalizeUndoSnapshot, getUndoStatus, undoLastApply } from './undo.js';
import type { Workspace } from './workspace.js';
import { initializeWorkspace, refreshWorkspaceState } from './workspace.js';
import { installSampleSources } from './sample.js';
import { importPdfFiles, type PdfImportFileInput } from './pdf-import.js';
import { importObsidianMarkdownFiles, type ObsidianImportFileInput } from './obsidian-import.js';
import { buildLinkGraph } from './graph.js';
import { exportStaticSite } from './export-static.js';

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

export interface ApiResult {
  status: number;
  body: unknown;
}

const DECISION_TO_STATUS: Record<AdjudicationDecision, LintIssueStatus> = {
  accept: 'resolved',
  reject: 'resolved',
  merge: 'resolved',
  defer: 'open',
  mute: 'muted',
  resolve: 'resolved',
};

function ok(body: unknown): ApiResult {
  return { status: 200, body };
}

function fail(code: keyof typeof ERROR_HTTP_STATUS, details?: Record<string, unknown>): ApiResult {
  return {
    status: ERROR_HTTP_STATUS[code],
    body: { code, message: ERROR_MESSAGES[code], hint: ERROR_HINTS[code], ...(details ? { details } : {}) },
  };
}

function adjudicationTextError(body: unknown): ApiResult | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return fail('CONFIG_INVALID', { field: 'body' });
  }
  const request = body as { actor?: unknown; note?: unknown };
  if (request.actor !== undefined && typeof request.actor !== 'string') {
    return fail('CONFIG_INVALID', { field: 'actor' });
  }
  if (request.note !== undefined && typeof request.note !== 'string') {
    return fail('CONFIG_INVALID', { field: 'note' });
  }
  return undefined;
}

export function adjudicationPath(workspace: Workspace): string {
  return join(workspace.root, '.lintwiki', 'adjudications.jsonl');
}

async function readAdjudications(workspace: Workspace) {
  try {
    const parsed = parseAdjudicationsDetailed(await readFile(adjudicationPath(workspace), 'utf8'));
    if (parsed.invalidLines.length > 0) {
      throw new LintWikiError('DB_ERROR', {
        detailMessage: '裁决历史包含损坏行，请修复 .lintwiki/adjudications.jsonl 后再继续。',
        details: { lines: parsed.invalidLines },
      });
    }
    return parsed.events;
  } catch (error) {
    if (error instanceof LintWikiError) throw error;
    // 只有不存在才等价于没有历史。权限/目录/IO 错误若吞成 []，
    // 已驳回结论会重新出现，随后一次新裁决还会让人误以为历史仍完整。
    if (isErrno(error, 'ENOENT')) return [];
    throw new LintWikiError('DB_ERROR', {
      detailMessage: '无法读取裁决历史，请检查 .lintwiki/adjudications.jsonl 的类型与权限；本次没有改写任何裁决。',
      cause: error,
    });
  }
}

function safeDecode(value: string): string | undefined {
  // URL 段里的畸形百分号（%E0、%ZZ 等）会让 decodeURIComponent 抛 URIError，
  // 落进 handleApi 就是 500 INTERNAL；对用户输入应返回 400。
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

export async function handleApi(
  workspace: Workspace,
  request: { method: string; path: string; body: unknown; query?: URLSearchParams },
): Promise<ApiResult> {
  const { method } = request;
  // app.ts 传的是 url.pathname（不含 query），这里做一次归一：
  // 这样直接传 "/api/search?q=x" 的内部调用也能工作。
  const parsed = new URL(request.path, 'http://127.0.0.1');
  const path = parsed.pathname;
  const query = request.query ?? parsed.searchParams;

  if (method === 'GET' && path === '/api/workspace') return workspaceInfo(workspace);
  if (method === 'POST' && path === '/api/workspace/init') return initWorkspace(workspace, request.body);
  if (method === 'POST' && path === '/api/open') return openTarget(workspace, request.body);

  // 未初始化时只放行只读概览，其他写/读数据接口明确拒绝。
  // 先校准一次：另一个实例可能刚刚完成了初始化（双击两次启动很常见）。
  if (workspace.needsInit) await refreshWorkspaceState(workspace);
  if (workspace.needsInit && path !== '/api/status') {
    return fail('CONFIG_INVALID', { reason: '工作区尚未初始化。', needsInit: true });
  }

  if (method === 'GET' && path === '/api/status') return status(workspace);
  if (method === 'GET' && path === '/api/source-snippet') {
    const sourcePath = query.get('path') ?? undefined;
    const lineParam = query.get('line');
    const line = lineParam !== null && /^\d+$/.test(lineParam) ? Number(lineParam) : undefined;
    const result = readSourceSnippet(workspace, sourcePath, line);
    if (!result.ok) return fail('CONFIG_INVALID', { reason: result.reason });
    return ok(result.snippet);
  }
  // 恢复接口会删临时文件、改 journal，必须落在 needsInit 门禁之后。
  if (method === 'GET' && path === '/api/recovery') return listRecovery(workspace);
  if (method === 'POST' && path.startsWith('/api/recovery/') && path.endsWith('/recover')) {
    const runId = safeDecode(path.slice('/api/recovery/'.length, -'/recover'.length));
    if (runId === undefined) return fail('CONFIG_INVALID', { reason: '运行标识包含非法编码。' });
    return recoverRun(workspace, runId);
  }
  if (method === 'POST' && path === '/api/issues/batch') return batchAdjudicate(workspace, request.body);
  if (method === 'GET' && path === '/api/undo') return ok(await getUndoStatus(workspace));
  if (method === 'POST' && path === '/api/undo') {
    const undone = await undoLastApply(workspace);
    return ok({ ok: true, ...undone });
  }
  if (method === 'GET' && path === '/api/issues') return listIssues(workspace);
  if (method === 'GET' && path.startsWith('/api/issues/')) return getIssue(workspace, path.slice('/api/issues/'.length));
  if (method === 'POST' && path.startsWith('/api/issues/') && path.endsWith('/adjudicate')) {
    const issueId = path.slice('/api/issues/'.length, -'/adjudicate'.length);
    if (issueId.length === 0) return fail('CONFIG_INVALID', { field: 'issueId' });
    return adjudicate(workspace, issueId, request.body);
  }
  if (method === 'GET' && path === '/api/pages') return listPages(workspace);
  if (method === 'GET' && path === '/api/graph') return getLinkGraph(workspace);
  if (method === 'GET' && path.startsWith('/api/pages/')) {
    const pageKey = safeDecode(path.slice('/api/pages/'.length));
    if (pageKey === undefined) return fail('CONFIG_INVALID', { reason: '页面标识包含非法编码。' });
    return getPage(workspace, pageKey);
  }
  if (method === 'GET' && path === '/api/source-status') return sourceStatus(workspace);
  if (method === 'POST' && path === '/api/scan') return scan(workspace);
  if (method === 'POST' && path === '/api/preview') return preview(workspace);
  if (method === 'POST' && path === '/api/sample') return loadSample(workspace);
  if (method === 'POST' && path === '/api/export/static') {
    try {
      const result = await exportStaticSite(workspace);
      return ok({ ok: true, ...result });
    } catch (error) {
      const publicError = toPublicError(error);
      return { status: ERROR_HTTP_STATUS[publicError.code] ?? 500, body: publicError };
    }
  }
  if (method === 'POST' && path === '/api/import/obsidian') {
    const body = (request.body ?? {}) as { files?: ObsidianImportFileInput[] };
    if (!body || typeof body !== 'object' || !Array.isArray(body.files)) {
      return fail('CONFIG_INVALID', { field: 'files' });
    }
    return ok(await importObsidianMarkdownFiles(workspace, body.files));
  }
  if (method === 'POST' && path === '/api/import/pdf') {
    const body = (request.body ?? {}) as { files?: PdfImportFileInput[]; parser?: string };
    if (!body || typeof body !== 'object' || !Array.isArray(body.files)) {
      return fail('CONFIG_INVALID', { field: 'files' });
    }
    if (body.parser !== undefined && body.parser !== 'builtin' && body.parser !== 'mineru') {
      return fail('CONFIG_INVALID', { field: 'parser' });
    }
    return ok(await importPdfFiles(workspace, body.files, body.parser === 'mineru' ? { parser: 'mineru' } : {}));
  }
  if (method === 'GET' && path.startsWith('/api/plans/')) {
    const planId = safeDecode(path.slice('/api/plans/'.length));
    if (planId === undefined) return fail('CONFIG_INVALID', { reason: '计划标识包含非法编码。' });
    return getPlan(workspace, planId);
  }
  if (method === 'POST' && path.startsWith('/api/plans/') && path.endsWith('/apply')) {
    const planId = safeDecode(path.slice('/api/plans/'.length, -'/apply'.length));
    if (planId === undefined) return fail('CONFIG_INVALID', { reason: '计划标识包含非法编码。' });
    return apply(workspace, planId, request.body);
  }
  if (method === 'GET' && path === '/api/runs') return listRuns(workspace);
  if (method === 'GET' && path === '/api/claims') return listClaims(workspace);
  if (method === 'POST' && path === '/api/claims/adjudicate') {
    return adjudicateClaim(workspace, request.body);
  }
  if (method === 'GET' && path === '/api/search') {
    return search(workspace, query.get('q') ?? '');
  }
  if (method === 'GET' && path === '/api/conflicts') return listConflicts(workspace);
  if (method === 'POST' && path === '/api/conflicts/adjudicate') {
    return adjudicateConflict(workspace, request.body);
  }

  return fail('NOT_FOUND');
}

async function status(workspace: Workspace): Promise<ApiResult> {
  const issues = await workspace.store.listIssues();
  const runs = await workspace.store.listRuns(5);
  const sources = await workspace.store.listSources();
  const pages = await workspace.store.listPages();

  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) {
    if (issue.status !== 'open') continue;
    counts[issue.severity] += 1;
  }

  return ok({
    ok: true,
    versions: { app: APP_VERSION, node: process.version, schema: SCHEMA_VERSION },
    needsInit: workspace.needsInit,
    workspace: workspace.root,
    provider: workspace.config.providers.default,
    counts,
    totals: {
      issues: issues.length,
      muted: issues.filter((issue) => issue.status === 'muted').length,
      resolved: issues.filter((issue) => issue.status === 'resolved').length,
      sources: sources.length,
      pages: pages.length,
    },
    recentRuns: runs,
  });
}

async function listIssues(workspace: Workspace): Promise<ApiResult> {
  const issues = await workspace.store.listIssues();
  return ok({ issues });
}

async function getIssue(workspace: Workspace, issueId: string): Promise<ApiResult> {
  const issue = await workspace.store.getIssue(issueId);
  if (!issue) return fail('NOT_FOUND', { issueId });
  const page = await readPage(workspace, issue.pageKey);
  return ok({
    issue,
    page: page ? { pageKey: page.pageKey, blocks: page.blocks } : null,
  });
}

async function adjudicate(workspace: Workspace, issueId: string, body: unknown): Promise<ApiResult> {
  const textError = adjudicationTextError(body);
  if (textError) return textError;
  const request = (body ?? {}) as AdjudicationRequest;
  const allowed: AdjudicationDecision[] = ['accept', 'reject', 'merge', 'defer', 'mute'];
  if (!allowed.includes(request.decision)) return fail('CONFIG_INVALID', { field: 'decision' });

  const issue = await workspace.store.getIssue(issueId);
  if (!issue) return fail('NOT_FOUND', { issueId });

  // 快照不含行号：行号随页面编辑漂移，把它算进去会让「忽略」在几行插入后失效。
  const snapshot = evidenceSnapshotHash([
    issue.ruleId,
    issue.pageKey,
    issue.blockKey ?? '',
    issue.evidence,
  ]);
  const event = {
    id: randomUUID(),
    targetType: 'issue' as const,
    targetKey: issue.fingerprint,
    decision: request.decision,
    actor: request.actor ?? 'local-user',
    note: request.note ?? '',
    evidenceSnapshotHash: snapshot,
    createdAt: new Date().toISOString(),
  };

  const status = await commitIssueDecision(workspace, issue, event);
  return ok({ ok: true, event, status });
}

type StoredIssue = NonNullable<Awaited<ReturnType<Workspace['store']['getIssue']>>>;

async function commitIssueDecision(
  workspace: Workspace,
  issue: StoredIssue,
  event: {
    id: string;
    targetType: 'issue';
    targetKey: string;
    decision: AdjudicationDecision;
    actor: string;
    note: string;
    evidenceSnapshotHash: string;
    createdAt: string;
  },
): Promise<LintIssueStatus> {
  const status = DECISION_TO_STATUS[event.decision];
  await workspace.store.setIssueStatus(issue.id, status);
  // 先提交状态，避免状态失败却提前写入裁决、重试被 mute 事件拦住。
  try {
    await appendAdjudicationToFile(adjudicationPath(workspace), event);
  } catch (error) {
    // JSONL 是 plan 的裁决事实源；追加失败必须撤回 SQLite 投影。
    await workspace.store.setIssueStatus(issue.id, issue.status);
    throw error;
  }
  return status;
}

/** 批量处理：单条失败不中断整批（跳过不存在的或已处理的项），但 JSONL 追加失败仍会触发回滚。 */
async function batchAdjudicate(workspace: Workspace, body: unknown): Promise<ApiResult> {
  const textError = adjudicationTextError(body);
  if (textError) return textError;
  const request = (body ?? {}) as { issueIds?: unknown; decision?: AdjudicationDecision; note?: string; actor?: string };
  if (!Array.isArray(request.issueIds) || request.issueIds.length === 0 || request.issueIds.length > 200 ||
      !request.issueIds.every((id): id is string => typeof id === 'string' && id.length > 0)) {
    return fail('CONFIG_INVALID', { field: 'issueIds' });
  }
  const allowed: AdjudicationDecision[] = ['accept', 'reject', 'merge', 'defer', 'mute'];
  if (!request.decision || !allowed.includes(request.decision)) return fail('CONFIG_INVALID', { field: 'decision' });

  const decision = request.decision;
  let processed = 0;
  let skipped = 0;
  for (const id of [...new Set(request.issueIds)]) {
    const issue = await workspace.store.getIssue(id);
    if (!issue || issue.status !== 'open') {
      skipped += 1;
      continue;
    }
    const snapshot = evidenceSnapshotHash([issue.ruleId, issue.pageKey, issue.blockKey ?? '', issue.evidence]);
    await commitIssueDecision(workspace, issue, {
      id: randomUUID(),
      targetType: 'issue',
      targetKey: issue.fingerprint,
      decision,
      actor: request.actor ?? 'local-user',
      note: request.note ?? '',
      evidenceSnapshotHash: snapshot,
      createdAt: new Date().toISOString(),
    });
    processed += 1;
  }
  return ok({ ok: true, decision, processed, skipped, status: DECISION_TO_STATUS[decision] });
}

interface PageView {
  pageKey: string;
  path: string;
  content: string;
  blocks: Array<{
    key: string;
    startLine: number;
    endLine: number;
    hash: string;
    provenance: BlockProvenanceRecord | null;
  }>;
  links: Array<{ kind: string; target: string; line: number }>;
  sources: Array<{ path: string; title: string | null }>;
  issues: unknown[];
  claims: Array<{ text: string; sourcePath: string; startLine: number }>;
}

async function loadSample(workspace: Workspace): Promise<ApiResult> {
  const result = await installSampleSources(workspace);
  return ok(result);
}

async function listPages(workspace: Workspace): Promise<ApiResult> {
  const pages = await workspace.store.listPages();
  return ok({ pages });
}

async function getLinkGraph(workspace: Workspace): Promise<ApiResult> {
  // 直接读磁盘上的 Wiki .md：手工新建或外部工具生成的页面还没进 pages 索引表时也能出现在图谱里。
  const { readdir } = await import('node:fs/promises');
  const { posix, relative: relPath } = await import('node:path');
  const inputs: Array<{ pageKey: string; path: string; content: string }> = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (!isRealPathWithin(workspace.wikiDir, full)) continue;
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const path = relPath(workspace.wikiDir, full).replaceAll('\\', '/');
        const pageKey = path.slice(0, -3);
        const content = await readFile(full, 'utf8').catch(() => null);
        if (content !== null) inputs.push({ pageKey: posix.normalize(pageKey), path, content });
      }
    }
  }
  await walk(workspace.wikiDir);
  return ok(buildLinkGraph(inputs));
}

async function readPage(workspace: Workspace, pageKey: string): Promise<PageView | undefined> {
  const indexed = await workspace.store.getPage(pageKey);
  const relative = indexed?.path ?? `${pageKey}.md`;
  // pageKey 来自 URL，可用编码的 .. 拼出 wikiDir 之外的路径，必须校验。
  const target = resolve(workspace.wikiDir, relative);
  // 用 realpath 校验：wiki/ 里存在指向工作区外的符号链接时，词法判断仍会放行。
  if (!isRealPathWithin(workspace.wikiDir, target)) return undefined;
  let content: string;
  try {
    content = await readFile(target, 'utf8');
  } catch {
    return undefined;
  }

  const blocks = parseBlocks(content).blocks.map((block) => ({
    key: block.key,
    startLine: block.startLine,
    endLine: block.endLine,
    hash: sha256(content.slice(block.contentStart, block.contentEnd)),
  }));
  const sources = (await workspace.store.listSources())
    .filter((source) => source.pageKey === pageKey)
    .map((source) => ({ path: source.path, title: source.title }));
  const issues = await workspace.store.listIssues({ pageKey });
  const provenance = await workspace.store.listProvenance(pageKey);
  const claims = await workspace.store.listClaims(pageKey);

  return {
    pageKey,
    path: relative,
    content,
    blocks: blocks.map((block) => ({
      ...block,
      provenance: provenance.find((item) => item.blockKey === block.key) ?? null,
    })),
    links: extractLinks(content).map((link) => ({ kind: link.kind, target: link.target, line: link.line })),
    sources,
    issues,
    claims,
  };
}

async function getPage(workspace: Workspace, pageKey: string): Promise<ApiResult> {
  const page = await readPage(workspace, pageKey);
  if (!page) return fail('NOT_FOUND', { pageKey });
  return ok(page);
}

/**
 * 只读比较磁盘与索引，返回待编译的来源变化。
 * 不覆写 sources.contentHash：preview 靠 contentHash 判断「来源变了但还没编译」，
 * 若扫描就更新哈希，扫描完再预览会显示「无变化」，用户永远编不进这次修改。
 */
async function sourceChangeSummary(workspace: Workspace) {
  const { scanMarkdown } = await import('@lintwiki/core');
  const files = await scanMarkdown(workspace.sourcesDir, { ignore: workspace.config.ignore });
  const known = await workspace.store.listSources();
  const knownByPath = new Map(known.map((item) => [item.path, item]));
  const seen = new Set(files.map((file) => file.path));
  const added = files.filter((file) => {
    const item = knownByPath.get(file.path);
    return item === undefined || item.pageKey === null;
  }).length;
  const modified = files.filter((file) => {
    const item = knownByPath.get(file.path);
    return item !== undefined && item.pageKey !== null && item.contentHash !== file.contentHash;
  }).length;
  const deleted = known.filter((item) => !seen.has(item.path)).length;
  return { scanned: files.length, added, modified, deleted };
}

/** 自动发现来源变更：只读轮询接口，不写 Wiki、不跑会落库的检查。 */
async function sourceStatus(workspace: Workspace): Promise<ApiResult> {
  const summary = await sourceChangeSummary(workspace);
  return ok({ ok: true, ...summary, pending: summary.added + summary.modified + summary.deleted });
}

async function scan(workspace: Workspace): Promise<ApiResult> {
  const summary = await sourceChangeSummary(workspace);
  const { runLintSuite } = await import('@lintwiki/core/lint/run-suite');
  await runLintSuite({ config: workspace.config, store: workspace.store, baseDir: workspace.root }).catch(() => undefined);
  return ok({ ok: true, ...summary });
}

async function preview(workspace: Workspace): Promise<ApiResult> {
  const plan = await buildPlan({ config: workspace.config, store: workspace.store, baseDir: workspace.root });
  return ok({ planId: plan.id, plan });
}

async function getPlan(workspace: Workspace, planId: string): Promise<ApiResult> {
  const stored = await workspace.store.getPlan(planId);
  if (!stored) return fail('NOT_FOUND', { planId });
  // 计划快照可能被手工改坏，裸 JSON.parse 会把 500 INTERNAL 甩给用户。
  try {
    return ok({ id: stored.id, status: stored.status, createdAt: stored.createdAt, plan: JSON.parse(stored.json) as unknown });
  } catch {
    return fail('DB_ERROR', { planId, reason: '计划快照已损坏。' });
  }
}

async function apply(workspace: Workspace, planId: string, body: unknown): Promise<ApiResult> {
  const request = (body ?? {}) as { confirm?: boolean; pageKeys?: unknown };
  if (request.confirm !== true) return fail('CONFIG_INVALID', { field: 'confirm' });
  let pageKeys: string[] | undefined;
  if (request.pageKeys !== undefined) {
    if (!Array.isArray(request.pageKeys) || !request.pageKeys.every((key) => typeof key === 'string')) {
      return fail('CONFIG_INVALID', { field: 'pageKeys', reason: 'pageKeys 必须是页面名称字符串数组。' });
    }
    pageKeys = [...new Set(request.pageKeys)];
  }

  // 写入前保存本次将覆盖页面的原文快照，供「撤销上一次应用」使用；
  // 若 apply 未实际写入文件或抛错，立即丢弃快照，避免留下未生效的可撤销项。
  const stored = await workspace.store.getPlan(planId);
  let snapshotId: string | null = null;
  if (stored) {
    try {
      const parsed = JSON.parse(stored.json) as { pages?: Array<{ action?: string; pagePath?: string; nextPageText?: string }> };
      const targets = (parsed.pages ?? [])
        .filter((page) => (page.action === 'create' || page.action === 'update') && typeof page.pagePath === 'string' && typeof page.nextPageText === 'string'
          && (!pageKeys || pageKeys.includes((page as { pageKey?: string }).pageKey ?? '')))
        .map((page) => ({ path: page.pagePath as string, afterText: page.nextPageText as string }));
      snapshotId = await captureUndoSnapshot(workspace, targets);
    } catch {
      // 快照失败不阻塞正常 apply，只是本次不提供撤销。
      snapshotId = null;
    }
  }
  try {
    const result = await applyPlan({
      config: workspace.config,
      store: workspace.store,
      planId,
      baseDir: workspace.root,
      ...(pageKeys ? { pageKeys } : {}),
    });
    if (result.writtenFiles.length === 0 || result.recoveryStatus !== 'completed') {
      await discardUndoSnapshot(workspace, snapshotId);
    } else if (snapshotId !== null) {
      await finalizeUndoSnapshot(workspace, snapshotId);
    }
    return ok(result);
  } catch (error) {
    await discardUndoSnapshot(workspace, snapshotId);
    throw error;
  }
}

async function listRuns(workspace: Workspace): Promise<ApiResult> {
  return ok({ runs: await workspace.store.listRuns(20) });
}

async function workspaceInfo(workspace: Workspace): Promise<ApiResult> {
  return ok({
    root: workspace.root,
    needsInit: workspace.needsInit,
    config: {
      sources: workspace.config.sources,
      wiki: workspace.config.wiki,
      pageMapping: workspace.config.pageMapping,
    },
  });
}

async function initWorkspace(workspace: Workspace, body: unknown): Promise<ApiResult> {
  const request = (body ?? {}) as {
    sources?: string;
    wiki?: string;
    pageMapping?: { strategy?: 'frontmatter' | 'directory' | 'explicit' };
  };
  const result = await initializeWorkspace(workspace, {
    sources: request.sources ?? '',
    wiki: request.wiki ?? '',
    pageMapping: request.pageMapping?.strategy ? { strategy: request.pageMapping.strategy } : undefined,
  });
  if (!result.ok) return fail('CONFIG_INVALID', { reason: result.reason });
  return ok({ ok: true, config: result.config });
}

async function openTarget(workspace: Workspace, body: unknown): Promise<ApiResult> {
  const request = (body ?? {}) as { target?: OpenTarget; pageKey?: string; sourcePath?: string; line?: unknown };
  if (!request.target) return fail('CONFIG_INVALID', { field: 'target' });
  const resolved = resolveOpenTarget(workspace, request.target, request.pageKey, request.sourcePath);
  if (!resolved.ok) return fail('CONFIG_INVALID', { reason: resolved.reason });
  const line = typeof request.line === 'number' && Number.isInteger(request.line) && request.line >= 1
    ? Math.min(request.line, 1_000_000)
    : undefined;
  const editorCommand = process.env.LINTWIKI_EDITOR?.trim();
  try {
    const opened = await openAtLine(resolved.path, line, {
      ...(editorCommand ? { editorCommand } : {}),
    });
    return ok({ ok: true, path: resolved.path, mode: opened.mode, ...(line !== undefined ? { line } : {}) });
  } catch (error) {
    throw openFailed(error, resolved.path);
  }
}

async function listRecovery(workspace: Workspace): Promise<ApiResult> {
  const { listJournalRunIds } = await import('@lintwiki/core/recovery/journal');
  const { inspectRecovery } = await import('@lintwiki/core/recovery/inspect');
  // 按文件名列举：损坏的记录也要出现在列表里，否则用户看不到它、也无法处理。
  const runIds = await listJournalRunIds(workspace.root);
  const wikiDir = resolve(workspace.root, workspace.config.wiki);
  const reports = [];
  for (const runId of runIds) reports.push(await inspectRecovery(workspace.root, { runId, wikiDir }));
  return ok({ reports });
}

async function recoverRun(workspace: Workspace, runId: string): Promise<ApiResult> {
  const { inspectRecovery } = await import('@lintwiki/core/recovery/inspect');
  const { cleanupTempFiles } = await import('@lintwiki/core/recovery/temp-files');
  const { repairIndex } = await import('@lintwiki/core/recovery/repair-index');
  const { runLintSuite } = await import('@lintwiki/core/lint/run-suite');
  const { markRecovered } = await import('@lintwiki/core/recovery/journal');
  const wikiDir = resolve(workspace.root, workspace.config.wiki);
  let report = await inspectRecovery(workspace.root, { runId, wikiDir });
  // 先判定可恢复，再清理临时文件：另一个实例可能正在用同一目录跑运行，
  // 对非可恢复（或不存在）的 runId 先行清理会误删正在进行的原子写。
  // 上次恢复可能已把 journal 标记 completed，却在计划状态收口前失败；允许继续重试。
  const retryCompleted = report.status === 'completed' && report.planId !== undefined &&
    ['planned', 'applying'].includes((await workspace.store.getPlan(report.planId))?.status ?? '');
  if (report.status !== 'recoverable' && report.status !== 'not_applied' && !retryCompleted) {
    return fail('RECOVERY_UNSAFE', { report });
  }
  const removedTempFiles = await cleanupTempFiles(workspace.root, wikiDir, report.files.map((file) => file.path));
  if (removedTempFiles > 0) report = await inspectRecovery(workspace.root, { runId, wikiDir });
  if (report.status !== 'recoverable' && report.status !== 'not_applied' && !retryCompleted) {
    return fail('RECOVERY_UNSAFE', { report });
  }
  const repaired = await repairIndex({ config: workspace.config, store: workspace.store, baseDir: workspace.root });
  const lint = await runLintSuite({ config: workspace.config, store: workspace.store, baseDir: workspace.root });
  if (report.planId && ['planned', 'applying'].includes((await workspace.store.getPlan(report.planId))?.status ?? '')) {
    await workspace.store.updatePlanStatus(report.planId,
      report.status === 'not_applied' ? 'planned' : 'applied');
  }
  await markRecovered(workspace.root, runId);
  return ok({ ok: true, runId, repaired, lint, removedTempFiles });
}

export { foldAdjudications, readAdjudications, toPublicError, LintWikiError };

async function listClaims(workspace: Workspace): Promise<ApiResult> {
  // 只返回候选（claims 区块）；entries 是已渲染进页面的条目，对它 accept 不会生效。
  const claims = (await workspace.store.listAllClaims()).filter((claim) => claim.blockKey === 'claims');
  const events = await readAdjudications(workspace);
  const decisions = foldClaimDecisions(events);
  const accepted = new Set(decisions.accepted.map((claim) => claim.claimKey));

  return ok(
    claims.map((claim) => ({
      claimKey: claim.claimKey,
      pageKey: claim.pageKey,
      text: claim.text,
      sourcePath: claim.sourcePath,
      startLine: claim.startLine,
      endLine: claim.endLine,
      provider: claim.provider,
      status: accepted.has(claim.claimKey)
        ? 'accepted'
        : isClaimRejected(claim, events)
          ? 'rejected'
          : 'candidate',
    })),
  );
}

async function adjudicateClaim(workspace: Workspace, body: unknown): Promise<ApiResult> {
  const textError = adjudicationTextError(body);
  if (textError) return textError;
  const request = (body ?? {}) as { claimKey?: string; decision?: AdjudicationDecision; note?: string };
  if (request.note !== undefined && typeof request.note !== 'string') return fail('CONFIG_INVALID', { field: 'note' });
  if (typeof request.claimKey !== 'string' || request.claimKey.trim().length === 0) return fail('CONFIG_INVALID', { field: 'claimKey' });
  if (request.decision !== 'accept' && request.decision !== 'reject') {
    return fail('CONFIG_INVALID', { field: 'decision' });
  }

  const claims = await workspace.store.listAllClaims();
  // 只允许裁决候选结论；对 entries 行（页面条目）落 accept 事件不会产生任何效果，
  // 应当明确报找不到，而不是写一条永远无效的裁决。
  const target = claims.find((claim) => claim.claimKey === request.claimKey && claim.blockKey === 'claims');
  if (!target) return fail('NOT_FOUND', { claimKey: request.claimKey });

  const event = {
    id: randomUUID(),
    targetType: 'claim' as const,
    targetKey: target.claimKey,
    decision: request.decision,
    actor: 'local-user',
    note: request.note ?? '',
    evidenceSnapshotHash: `${target.sourcePath}:${target.startLine}:${target.endLine}`,
    createdAt: new Date().toISOString(),
    legacyTargetKeys: claimKeyCandidates(target).slice(1),
    ...(request.decision === 'accept'
      ? {
          payload: {
            text: target.text,
            sourcePath: target.sourcePath,
            startLine: target.startLine,
            endLine: target.endLine,
            provider: target.provider,
          },
        }
      : {}),
  };

  await appendAdjudicationToFile(adjudicationPath(workspace), event);
  return ok({ ok: true, event });
}

async function listConflicts(workspace: Workspace): Promise<ApiResult> {
  const events = await readAdjudications(workspace);
  const decisions = foldClaimDecisions(events);
  const claims = await workspace.store.listAllClaims();
  const conflicts = computeStoredConflicts(claims, { rejectedKeys: decisions.rejectedKeys });
  return ok({ conflicts });
}

const conflictDecisions = new WeakMap<Workspace, Promise<unknown>>();

/** 同一服务进程内串行执行完整读-判-写；过期请求绝不覆盖已提交胜方。 */
async function adjudicateConflict(workspace: Workspace, body: unknown): Promise<ApiResult> {
  const previous = conflictDecisions.get(workspace) ?? Promise.resolve();
  const current = previous.then(
    () => adjudicateConflictExclusive(workspace, body),
    () => adjudicateConflictExclusive(workspace, body),
  );
  conflictDecisions.set(workspace, current);
  try {
    return await current;
  } finally {
    if (conflictDecisions.get(workspace) === current) conflictDecisions.delete(workspace);
  }
}

async function adjudicateConflictExclusive(workspace: Workspace, body: unknown): Promise<ApiResult> {
  const textError = adjudicationTextError(body);
  if (textError) return textError;
  const request = (body ?? {}) as { conflictKey?: string; winnerClaimKey?: string; note?: string };
  if (typeof request.conflictKey !== 'string' || request.conflictKey.trim().length === 0 ||
      typeof request.winnerClaimKey !== 'string' || request.winnerClaimKey.trim().length === 0) {
    return fail('CONFIG_INVALID', { field: typeof request.conflictKey !== 'string' || request.conflictKey.trim().length === 0 ? 'conflictKey' : 'winnerClaimKey' });
  }

  const events = await readAdjudications(workspace);
  const decisions = foldClaimDecisions(events);
  const allClaims = await workspace.store.listAllClaims();
  const conflicts = computeStoredConflicts(allClaims, { rejectedKeys: decisions.rejectedKeys });
  const historicalConflictKeys = new Set(computeStoredConflicts(allClaims).map((conflict) => conflict.conflictKey));
  const target = conflicts.find((conflict) => conflict.conflictKey === request.conflictKey);
  // 已裁决的冲突不能覆盖另一用户刚提交的选择；从未存在的冲突仍是 404。
  if (!target) {
    const alreadyResolved = historicalConflictKeys.has(request.conflictKey);
    return alreadyResolved
      ? fail('BLOCK_CONFLICT', { reason: '该冲突已由另一项裁决处理，请刷新后查看最新状态。', conflictKey: request.conflictKey })
      : fail('NOT_FOUND', { conflictKey: request.conflictKey });
  }
  if (!target.claims.some((claim) => claim.claimKey === request.winnerClaimKey)) {
    return fail('CONFIG_INVALID', { field: 'winnerClaimKey', reason: '胜方必须是冲突组成员之一。' });
  }

  const records = new Map(allClaims.map((claim) => [claim.claimKey, claim]));
  const winner = records.get(request.winnerClaimKey);
  if (!winner) return fail('NOT_FOUND', { claimKey: request.winnerClaimKey });

  // 与 CLI 共用同一实现：成员裁决事件 + 问题收口（事件与状态），两端终态一致。
  const applied = await applyConflictDecision({
    events,
    pageKey: target.pageKey,
    conflictKey: target.conflictKey,
    decision: 'resolve',
    note: request.note ?? '',
    store: workspace.store,
    append: (item) => appendAdjudicationToFile(adjudicationPath(workspace), item),
    winner: {
      claimKey: winner.claimKey,
      legacyTargetKeys: claimKeyCandidates(winner).slice(1),
      text: winner.text,
      sourcePath: winner.sourcePath,
      startLine: winner.startLine,
      endLine: winner.endLine,
      provider: winner.provider,
    },
    members: target.claims.map((claim) => ({
      claimKey: claim.claimKey,
      legacyTargetKeys: claimKeyCandidates(records.get(claim.claimKey)!).slice(1),
      text: claim.text,
      sourcePath: claim.sourcePath,
      startLine: claim.startLine,
      endLine: claim.endLine,
      provider: claim.provider,
    })),
  });

  return ok({ ok: true, conflictKey: target.conflictKey, winner: winner.claimKey, rejected: applied.rejected });
}

async function search(workspace: Workspace, query: string): Promise<ApiResult> {
  const trimmed = query.trim();
  if (trimmed.length === 0) return ok({ query: '', hits: [] });

  const matchQuery = buildMatchQuery(trimmed);
  if (!matchQuery) return ok({ query: trimmed, hits: [] });

  // 1) 精确短语 AND；2) 无结果且是英文单词时试前缀通配（red → Redis）；
  // 3) 仍无结果且是多词时降级为 OR 匹配。合并去重后按标题命中优先排序。
  const merged = new Map<string, { pageKey: string; path: string; raw: string; score: number }>();
  const tryCollect = async (expression: string | null) => {
    if (!expression) return;
    for (const hit of await workspace.store.searchPages(expression)) {
      const existing = merged.get(hit.pageKey);
      if (!existing || hit.score < existing.score) merged.set(hit.pageKey, hit);
    }
  };
  await tryCollect(matchQuery);
  if (merged.size === 0) await tryCollect(buildPrefixMatchQuery(trimmed));
  if (merged.size === 0) await tryCollect(buildFallbackOrQuery(trimmed));

  const ranked = rankWithTitleBoost([...merged.values()], trimmed).slice(0, 50);
  const hits = toHits(ranked, trimmed).map((hit) => ({
    ...hit,
    titleMatch: ranked.find((item) => item.pageKey === hit.pageKey)?.titleMatch ?? false,
  }));
  return ok({ query: trimmed, hits });
}
