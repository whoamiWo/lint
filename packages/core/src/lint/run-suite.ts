import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { LintWikiConfig } from '../config/schema.js';
import { foldAdjudications, isIssueSuppressedByFold, parseAdjudicationsStrict } from '../adjudication/jsonl.js';
import { makeIssue, runLintOnPage, type LintIssueDraft } from './engine.js';
import { parseBlocks } from '../markdown/block.js';
import { scanMarkdown } from '../markdown/scan.js';
import { computeStoredConflicts } from '../claims/conflicts-db.js';
import { foldClaimDecisions } from '../adjudication/claims.js';
import type { PlanPage } from '../plan/types.js';
import type { NewLintIssue, StorePort } from '../ports/store.js';
import { assertUniquePageKeys, pageKeyFromMarkdownPath } from '../mapping/wiki-files.js';
import { LintWikiError } from '../errors/codes.js';
import { isRealPathWithin, isWithinPath } from '../fs/path-guard.js';

export interface RunLintSuiteOptions {
  config: LintWikiConfig;
  store: StorePort;
  baseDir?: string;
  now?: () => Date;
  planPages?: readonly PlanPage[];
}

export interface LintSuiteResult {
  created: number;
  reopened: number;
  resolved: number;
  checkedPages: number;
}

function planConflictDrafts(page: PlanPage | undefined, pageText: string): LintIssueDraft[] {
  if (!page) return [];
  const targets = page.blocks.filter((block) => block.action === 'conflict' || block.action === 'unknown_baseline');
  if (targets.length === 0) return [];
  const spanByKey = new Map(parseBlocks(pageText).blocks.map((span) => [span.key, span]));
  return targets.map((block) => {
    const ruleId = block.action === 'conflict' ? 'AUTO_BLOCK_CONFLICT' : 'BLOCK_BASELINE_MISSING';
    return makeIssue(ruleId, {
      pageKey: page.pageKey,
      blockKey: block.blockKey,
      line: spanByKey.get(block.blockKey)?.startLine ?? 1,
      evidence: `${block.action}:${block.blockKey}:${block.baselineHash ?? 'none'}`,
    });
  });
}

async function readAdjudications(baseDir: string) {
  try {
    return parseAdjudicationsStrict(await readFile(join(baseDir, '.lintwiki', 'adjudications.jsonl'), 'utf8'));
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return [];
    throw new LintWikiError('DB_ERROR', {
      detailMessage: '无法读取裁决历史，请检查 .lintwiki/adjudications.jsonl 的类型与权限。',
      cause: error,
    });
  }
}

export async function runLintSuite(options: RunLintSuiteOptions): Promise<LintSuiteResult> {
  const baseDir = options.baseDir ?? process.cwd();
  const wikiDir = resolve(baseDir, options.config.wiki);
  const wikiFiles = await scanMarkdown(wikiDir);
  assertUniquePageKeys(wikiFiles);
  const knownPageKeys = new Set<string>(wikiFiles.map((file) => pageKeyFromMarkdownPath(file.path)));
  // 页面真实路径：扫描结果可能带大小写不同的扩展名（Foo.MD），
  // 自行回拼 `${pageKey}.md` 在大小写敏感的文件系统上会读不到文件。
  const pathByPageKey = new Map<string, string>(wikiFiles.map((file) => [pageKeyFromMarkdownPath(file.path), file.path]));
  const scopeKeys = [...knownPageKeys].sort();
  const openIssuesBefore = await options.store.listIssues({ status: 'open' });
  const pendingPages = new Map(openIssuesBefore
    .filter((issue) => issue.ruleId === 'PAGE_NOT_COMPILED' || issue.ruleId === 'AUTO_BLOCK_CONFLICT')
    .map((issue) => [issue.pageKey, issue]));
  const adjudications = await readAdjudications(baseDir);
  const foldedAdjudications = foldAdjudications(adjudications);
  const foldedClaims = foldClaimDecisions(adjudications, foldedAdjudications);
  const rejectedClaimKeys = foldedClaims.rejectedKeys;
  const resolvedClaimKeys = new Set([...foldedClaims.acceptedKeys, ...rejectedClaimKeys]);
  const allClaims = await options.store.listAllClaims();
  const conflicts = computeStoredConflicts(allClaims, { rejectedKeys: rejectedClaimKeys });
  const now = options.now ?? (() => new Date());
  const seenAt = now().toISOString();
  let created = 0;
  let reopened = 0;
  let resolved = 0;

  const planPageByKey = new Map((options.planPages ?? []).map((page) => [page.pageKey, page]));
  const conflictsByPage = new Map<string, typeof conflicts>();
  for (const conflict of conflicts) {
    conflictsByPage.set(conflict.pageKey, [...(conflictsByPage.get(conflict.pageKey) ?? []), conflict]);
  }
  const lowEvidenceByPage = new Map<string, typeof allClaims>();
  for (const claim of allClaims) {
    if (claim.blockKey !== 'claims' || resolvedClaimKeys.has(claim.claimKey)) continue;
    if (claim.confidence !== null && claim.confidence >= 0.5) continue;
    lowEvidenceByPage.set(claim.pageKey, [...(lowEvidenceByPage.get(claim.pageKey) ?? []), claim]);
  }
  const pendingIssuesByPage = new Map<string, typeof openIssuesBefore>();
  for (const issue of openIssuesBefore) {
    pendingIssuesByPage.set(issue.pageKey, [...(pendingIssuesByPage.get(issue.pageKey) ?? []), issue]);
  }

  const scanOne = async (pageKey: string): Promise<{ created: number; reopened: number; resolved: number }> => {
    const pagePath = planPageByKey.get(pageKey)?.pagePath ?? pathByPageKey.get(pageKey) ?? `${pageKey}.md`;
    const targetPath = resolve(wikiDir, pagePath);
    if (!isWithinPath(wikiDir, targetPath) || !isRealPathWithin(wikiDir, targetPath)) {
      throw new LintWikiError('CONFIG_INVALID', { detailMessage: '页面路径指向 Wiki 外。', details: { path: pagePath } });
    }
    const text = await readFile(targetPath, 'utf8');
    const baselineBlockKeys = new Set((await options.store.listBlocks(pageKey)).map((block) => block.blockKey));
    const planned = planPageByKey.get(pageKey);
    const pagePending = (pendingIssuesByPage.get(pageKey) ?? []);
    const pagePlan = planned ?? (pendingPages.has(pageKey) ? {
        pageKey, pagePath, action: 'skipped', pageHashBefore: null, nextPageText: null,
        claims: [], sourcePaths: pagePending.filter((issue) => issue.sourcePath)
          .map((issue) => issue.sourcePath as string),
        blocks: pagePending.filter((issue) => issue.ruleId === 'AUTO_BLOCK_CONFLICT')
          .map((issue) => ({
            blockKey: issue.blockKey ?? 'entries', action: 'conflict', currentHash: null,
            baselineHash: issue.evidence.split(':').at(-1) ?? null,
            nextHash: '', diff: { added: 0, removed: 0, unchanged: 0, identical: false, rows: [] },
          })),
      } satisfies PlanPage : undefined);
    const lifecycleDrafts: LintIssueDraft[] = [];
    if (planned && planned.action !== 'source_removed' && planned.action !== 'conflict' && planned.action !== 'skipped') {
      const existing = await options.store.listIssues({ pageKey });
      for (const issue of existing) {
        if ((issue.ruleId === 'PAGE_NOT_COMPILED' || issue.ruleId === 'AUTO_BLOCK_CONFLICT') && issue.status === 'open') {
          lifecycleDrafts.push(makeIssue(issue.ruleId, issue));
        }
      }
    }

    if (pagePlan?.action === 'source_removed') {
      lifecycleDrafts.push(
        makeIssue('SOURCE_DELETED', {
          pageKey,
          sourcePath: pagePlan.sourcePaths[0] ?? null,
          line: 1,
          evidence: pagePlan.sourcePaths[0] ?? pageKey,
        }),
      );
    }
    if (pagePlan && (pagePlan.action === 'conflict' || pagePlan.action === 'skipped')) {
      lifecycleDrafts.push(
        makeIssue('PAGE_NOT_COMPILED', {
          pageKey,
          sourcePath: pagePlan.sourcePaths[0] ?? null,
          line: 1,
          evidence: pagePlan.sourcePaths[0] ?? pageKey,
        }),
      );
    }

    // plan 侧已经把 unknown_baseline 的区块报成 BLOCK_BASELINE_MISSING；
    // 引擎再按「不在基线里」报一条同义告警，同一区块会出现两条措辞不同的问题。
    const planMissingBaseline = new Set(
      (pagePlan?.blocks ?? []).filter((block) => block.action === 'unknown_baseline').map((block) => block.blockKey),
    );
    const engineDrafts = runLintOnPage({
      pageKey,
      pageText: text,
      knownPageKeys,
      ...(baselineBlockKeys.size > 0 ? { baselineBlockKeys } : {}),
    }).filter((draft) => !(draft.ruleId === 'BLOCK_BASELINE_MISSING' && draft.blockKey !== null && planMissingBaseline.has(draft.blockKey)));

    const drafts = [
      ...engineDrafts,
      ...planConflictDrafts(pagePlan, text),
      ...lifecycleDrafts,
      ...claimConflictDrafts(conflictsByPage.get(pageKey) ?? [], pageKey),
      ...lowEvidenceDrafts(lowEvidenceByPage.get(pageKey) ?? [], pageKey, resolvedClaimKeys),
    ].filter((draft) => !isIssueSuppressedByFold(draft, foldedAdjudications));

    const issueDrafts = drafts.map((draft): NewLintIssue => ({ ...draft }));
    if (options.store.reconcilePageIssues) {
      return options.store.reconcilePageIssues(pageKey, issueDrafts, seenAt);
    }
    const result = await options.store.syncIssues(pageKey, issueDrafts, seenAt);
    const closed = await options.store.resolveMissingIssues(
      pageKey,
      drafts.map((draft) => draft.fingerprint),
      seenAt,
    );
    return { ...result, resolved: closed };
  };

  // 扫描只读磁盘与解析，写入按页收口放进同一事务，避免 N 页 × 多次 fsync。
  if (options.store.transaction && options.store.reconcilePageIssues) {
    const results = await options.store.transaction(async () => {
      const out: Array<{ created: number; reopened: number; resolved: number }> = [];
      for (const pageKey of scopeKeys) out.push(await scanOne(pageKey));
      return out;
    });
    for (const r of results) {
      created += r.created;
      reopened += r.reopened;
      resolved += r.resolved;
    }
  } else {
    for (const pageKey of scopeKeys) {
      const r = await scanOne(pageKey);
      created += r.created;
      reopened += r.reopened;
      resolved += r.resolved;
    }
  }

  // 套件级收敛：页面已从 Wiki 删除（或从未纳入本次范围）时，
  // 它的 open 问题没有任何逐页路径会去关闭，必须在这里兜底。
  const openPageKeys = new Set((await options.store.listIssues({ status: 'open' })).map((issue) => issue.pageKey));
  for (const pageKey of openPageKeys) {
    if (knownPageKeys.has(pageKey)) continue;
    resolved += await options.store.resolveMissingIssues(pageKey, [], seenAt);
  }

  return { created, reopened, resolved, checkedPages: scopeKeys.length };
}

/**
 * CLAIM_CONFLICT 的触发入口。
 * line 固定为 1，evidence 为冲突指纹：这样同一冲突组的指纹稳定，
 * 裁决后冲突组消失时 resolveMissingIssues 才能自动关闭它。
 */
function claimConflictDrafts(
  conflicts: readonly import('../claims/conflicts-db.js').StoredConflict[],
  pageKey: string,
): LintIssueDraft[] {
  return conflicts
    .filter((conflict) => conflict.pageKey === pageKey)
    .map((conflict) =>
      makeIssue('CLAIM_CONFLICT', {
        pageKey,
        line: 1,
        evidence: `${conflict.conflictKey}:${conflict.subject}:${conflict.predicate}`,
      }),
    );
}

/**
 * CLAIM_LOW_EVIDENCE：置信度缺失或偏低的**候选**。
 * entries 是页面已渲染的条目，由渲染时决定可信度，不属于待裁决候选：
 * 远端 provider 生成时 entries 的 confidence 本就是 null，若一并判定，
 * 每次 apply 都会把整页条目报成「证据不足」。
 * evidence 用 claimKey 保证指纹稳定；Claim 被替换为高置信度后指纹消失，
 * resolveMissingIssues 会自动关闭它。
 */
function lowEvidenceDrafts(
  claims: readonly import('../ports/store.js').ClaimRecord[],
  pageKey: string,
  decidedClaimKeys: ReadonlySet<string>,
): LintIssueDraft[] {
  return claims
    .filter((claim) => claim.pageKey === pageKey && claim.blockKey === 'claims' && !decidedClaimKeys.has(claim.claimKey))
    .filter((claim) => claim.confidence === null || claim.confidence < 0.5)
    .map((claim) =>
      makeIssue('CLAIM_LOW_EVIDENCE', {
        pageKey,
        blockKey: claim.blockKey,
        sourcePath: claim.sourcePath,
        line: claim.startLine,
        evidence: `${claim.claimKey}:${claim.confidence ?? 'unknown'}`,
      }),
    );
}
