import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseAdjudicationsDetailed } from '@lintwiki/core/adjudication/jsonl';
import { applyConflictDecision, foldClaimDecisions, isClaimRejected } from '@lintwiki/core/adjudication/claims';
import { appendAdjudicationToFile } from '@lintwiki/core/adjudication/append';
import type { ClaimPayload } from '@lintwiki/core/adjudication/types';
import { claimKeyCandidates } from '@lintwiki/core/claims/normalize';
import { computeStoredConflicts } from '@lintwiki/core/claims/conflicts-db';
import { SqliteStore } from '@lintwiki/storage';
import { LintWikiError, ERROR_HINTS } from '@lintwiki/core';

function reportStoreError(error: unknown, err: (text: string) => void): number {
  if (error instanceof LintWikiError) err(`${error.message}\n提示：${ERROR_HINTS[error.code]}\n`);
  else err(`${error instanceof Error ? error.message : '未知错误'}\n`);
  return 2;
}

export interface ClaimsOptions {
  cwd: string;
  action: 'list' | 'accept' | 'reject';
  key?: string;
  note?: string;
  json?: boolean;
  out: (text: string) => void;
  err: (text: string) => void;
}

function adjudicationPath(root: string): string {
  return join(root, '.lintwiki', 'adjudications.jsonl');
}

async function readDecisions(root: string) {
  try {
    const parsed = parseAdjudicationsDetailed(await readFile(adjudicationPath(root), 'utf8'));
    if (parsed.invalidLines.length > 0) {
      throw new LintWikiError('DB_ERROR', {
        detailMessage: `裁决历史第 ${parsed.invalidLines.join('、')} 行损坏；为避免丢失已有裁决，本次操作已停止。`,
      });
    }
    return parsed.events;
  } catch (error) {
    if (error instanceof LintWikiError) throw error;
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return [];
    throw new LintWikiError('DB_ERROR', {
      detailMessage: '无法读取裁决历史，请检查 .lintwiki/adjudications.jsonl 的类型与权限。',
      cause: error,
    });
  }
}

/**
 * claims list/accept/reject。
 * accept 会把 claim 内容写进 JSONL payload，使已接受内容不依赖 SQLite 存活。
 */
export async function runClaimsCommand(options: ClaimsOptions): Promise<number> {
  let store: SqliteStore;
  try {
    store = new SqliteStore({ filename: join(options.cwd, '.lintwiki', 'index.sqlite') });
  } catch (error) {
    return reportStoreError(error, options.err);
  }
  try {
    // entries 区块存的是「已渲染进页面的条目」，不是待裁决候选。
    // 混进来会让用户对着一个 accept 无效的 key 点确认，实际什么都没发生。
    const allClaims = (await store.listAllClaims()).filter((claim) => claim.blockKey === 'claims');
    const events = await readDecisions(options.cwd);
    const decisions = foldClaimDecisions(events);
    const acceptedKeys = new Set(decisions.accepted.map((claim) => claim.claimKey));

    if (options.action === 'list') {
      const rows = allClaims.map((claim) => ({
        claimKey: claim.claimKey,
        pageKey: claim.pageKey,
        text: claim.text,
        source: `${claim.sourcePath}:${claim.startLine}`,
        provider: claim.provider,
        status: acceptedKeys.has(claim.claimKey)
          ? 'accepted'
          : isClaimRejected(claim, events)
            ? 'rejected'
            : 'candidate',
      }));

      if (options.json) {
        options.out(`${JSON.stringify(rows, null, 2)}\n`);
        return 0;
      }
      if (rows.length === 0) {
        options.out('还没有候选结论。先运行 extract --persist 生成候选。\n');
        return 0;
      }
      for (const row of rows) {
        options.out(`[${row.status}] ${row.text}\n  来源：${row.source} · ${row.provider}\n  key：${row.claimKey}\n`);
      }
      return 0;
    }

    if (!options.key) {
      options.err(`请用 --key 指定候选结论。\n`);
      return 2;
    }
    const target = allClaims.find((claim) => claim.claimKey === options.key);
    if (!target) {
      options.err('找不到这条候选结论，请先运行 claims list 查看 key。\n');
      return 2;
    }

    const payload: ClaimPayload | undefined =
      options.action === 'accept'
        ? {
            text: target.text,
            sourcePath: target.sourcePath,
            startLine: target.startLine,
            endLine: target.endLine,
            provider: target.provider,
          }
        : undefined;

    await appendAdjudicationToFile(adjudicationPath(options.cwd), {
      id: randomUUID(),
      targetType: 'claim',
      targetKey: target.claimKey,
      decision: options.action === 'accept' ? 'accept' : 'reject',
      actor: 'local-user',
      note: options.note ?? '',
      evidenceSnapshotHash: `${target.sourcePath}:${target.startLine}:${target.endLine}`,
      createdAt: new Date().toISOString(),
      legacyTargetKeys: claimKeyCandidates(target).slice(1),
      ...(payload ? { payload } : {}),
    });

    options.out(
      options.action === 'accept'
        ? `已接受：${target.text}\n下次预览并应用后，它会出现在页面里。\n`
        : `已驳回：${target.text}\n`,
    );
    return 0;
  } finally {
    await store.close();
  }
}

export interface ConflictsOptions {
  cwd: string;
  action: 'list' | 'resolve';
  conflictKey?: string;
  winnerClaimKey?: string;
  note?: string;
  json?: boolean;
  out: (text: string) => void;
  err: (text: string) => void;
}

/**
 * conflicts list / resolve。
 * resolve 的语义与 Web 一致：接受胜方、驳回其余成员，不自动改写 Wiki。
 */
export async function runConflictsCommand(options: ConflictsOptions): Promise<number> {
  let store: SqliteStore;
  try {
    store = new SqliteStore({ filename: join(options.cwd, '.lintwiki', 'index.sqlite') });
  } catch (error) {
    return reportStoreError(error, options.err);
  }
  try {
    const events = await readDecisions(options.cwd);
    const decisions = foldClaimDecisions(events);
    const allClaims = await store.listAllClaims();
    const conflicts = computeStoredConflicts(allClaims, { rejectedKeys: decisions.rejectedKeys });

    if (options.action === 'list') {
      if (options.json) {
        options.out(`${JSON.stringify(conflicts, null, 2)}\n`);
        return 0;
      }
      if (conflicts.length === 0) {
        options.out('没有需要裁决的冲突。\n');
        return 0;
      }
      for (const conflict of conflicts) {
        options.out(`${conflict.subject} · ${conflict.predicate}（${conflict.pageKey}）\n`);
        for (const claim of conflict.claims) {
          options.out(`  - ${claim.text}（${claim.sourcePath}:${claim.startLine} · ${claim.provider}）\n`);
          options.out(`    key：${claim.claimKey}\n`);
        }
        options.out(`  冲突 key：${conflict.conflictKey}\n`);
      }
      return 0;
    }

    if (!options.conflictKey || !options.winnerClaimKey) {
      options.err('请用 --conflict 与 --winner 指定冲突组和胜方。\n');
      return 2;
    }
    const target = conflicts.find((conflict) => conflict.conflictKey === options.conflictKey);
    if (!target) {
      options.err('找不到这个冲突组，请先运行 conflicts list。\n');
      return 2;
    }
    const winner = target.claims.find((claim) => claim.claimKey === options.winnerClaimKey);
    if (!winner) {
      options.err('胜方必须是该冲突组成员，请先运行 conflicts list 查看 key。\n');
      return 2;
    }

    const path = adjudicationPath(options.cwd);
    const note = options.note ?? '';

    // 与 Web 共用同一实现：成员裁决事件 + 问题收口（事件与状态），两端终态一致。
    const result = await applyConflictDecision({
      events,
      pageKey: target.pageKey,
      conflictKey: target.conflictKey,
      decision: 'resolve',
      note,
      store,
      append: (event) => appendAdjudicationToFile(path, event),
      winner: {
        claimKey: winner.claimKey,
        legacyTargetKeys: claimKeyCandidates(allClaims.find((claim) => claim.claimKey === winner.claimKey)!).slice(1),
        text: winner.text,
        sourcePath: winner.sourcePath,
        startLine: winner.startLine,
        endLine: winner.endLine,
        provider: winner.provider,
      },
      members: target.claims.map((claim) => {
        const stored = allClaims.find((item) => item.claimKey === claim.claimKey);
        return {
        claimKey: claim.claimKey,
        legacyTargetKeys: stored ? claimKeyCandidates(stored).slice(1) : [],
        text: claim.text,
        sourcePath: claim.sourcePath,
        startLine: claim.startLine,
        endLine: claim.endLine,
        provider: claim.provider,
        };
      }),
    });

    options.out(
      `已裁决：${winner.text}\n驳回 ${target.claims.length - 1} 条相反结论。${result.issueUpdated ? '' : '（没有对应的未决问题需要收口）'}\n下次预览并应用后，胜方条目会进入页面。\n`,
    );
    return 0;
  } finally {
    await store.close();
  }
}
