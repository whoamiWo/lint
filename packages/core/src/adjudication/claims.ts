import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { AdjudicationEvent, ClaimPayload } from './types.js';
import { evidenceSnapshotHash, foldAdjudications, parseAdjudications } from './jsonl.js';
import { claimKeyCandidates } from '../claims/normalize.js';
import { encodeCodeSpan } from '../markdown/source-ref.js';
import type { LintIssueRecord, LintIssueStatus } from '../ports/store.js';

export interface AcceptedClaim extends ClaimPayload {
  claimKey: string;
  acceptedAt: string;
}

export interface ClaimDecisionSummary {
  accepted: AcceptedClaim[];
  rejectedKeys: Set<string>;
  acceptedKeys: Set<string>;
}

/**
 * 从裁决事件折叠出 claim 决策。
 * 以最后一条事件为准；accept 必须带 payload 才能重建内容。
 */
export function foldClaimDecisions(
  events: readonly AdjudicationEvent[],
  preFolded?: ReturnType<typeof foldAdjudications>,
): ClaimDecisionSummary {
  const folded = preFolded ?? foldAdjudications(events);
  const accepted: AcceptedClaim[] = [];
  const acceptedKeys = new Set<string>();
  const rejectedKeys = new Set<string>();

  const related = new Map<string, AdjudicationEvent[]>();
  for (const event of events) {
    if (event.targetType !== 'claim') continue;
    for (const key of [event.targetKey, ...(event.legacyTargetKeys ?? [])]) {
      const list = related.get(key) ?? [];
      list.push(event);
      related.set(key, list);
    }
  }

  const canonical = new Map<string, string>();
  const terminal = new Map<string, AdjudicationEvent>();
  const seen = new Set<string>();
  for (const event of events) {
    if (event.targetType !== 'claim') continue;
    for (const key of [event.targetKey, ...(event.legacyTargetKeys ?? [])]) {
      seen.add(key);
      if (!canonical.has(key) || event.legacyTargetKeys?.includes(key)) canonical.set(key, event.targetKey);
      if (event.decision !== 'defer') {
        const previous = terminal.get(key);
        const stableRejected = previous?.targetKey !== key &&
          (previous?.decision === 'reject' || previous?.decision === 'mute');
        // 旧键自己的后续事件不能覆盖已经通过别名关系驳回它的稳定键终态。
        if (!stableRejected) terminal.set(key, event);
      }
    }
  }
  // 优先处理稳定键，再让旧键跟随已接受的稳定身份；保持旧有稳定键 reject 优先规则。
  for (const key of [...seen].sort((a, b) => Number(a !== canonical.get(a)) - Number(b !== canonical.get(b)))) {
    const event = terminal.get(key);
    if (!event) continue;
    if (event.decision === 'reject' || event.decision === 'mute' ||
        (event.targetKey !== key && terminal.get(event.targetKey) === event &&
          (event.decision === 'accept' || event.decision === 'merge') &&
          (folded.get(`claim:${event.targetKey}`)?.eventId !== event.id ||
            folded.get(`claim:${key}`)?.eventId === event.id))) {
      rejectedKeys.add(key);
      continue;
    }
    const acceptedPayload = findPayload(events, key) ??
      (canonical.get(key) !== key ? findPayload(events, canonical.get(key) ?? key) : undefined);
    if (!acceptedPayload) continue;
    accepted.push({ ...acceptedPayload, claimKey: key, acceptedAt: event.createdAt });
    acceptedKeys.add(key);
  }

  // 同一 claim 只保留一条，避免重复 accept 造成重复条目。
  const unique = new Map<string, AcceptedClaim>();
  for (const claim of accepted) {
    // accept/merge 的别名指向同一稳定结论，旧键条目不能因自身 payload 再保留一份。
    // reject 已在上面逐键处理，不受这里的接受投影去重影响。
    const stableKey = canonical.get(claim.claimKey) ?? claim.claimKey;
    if (canonical.get(claim.claimKey) !== claim.claimKey && acceptedKeys.has(stableKey)) continue;
    unique.set(stableKey, { ...claim, claimKey: stableKey });
  }
  return { accepted: [...unique.values()], rejectedKeys, acceptedKeys };
}

/**
 * 这条候选是否已被驳回/静音。
 * claimKey 已不含行号；历史裁决事件按旧键（含行号）落盘，
 * 用 claimKeyCandidates 同时匹配新键与全部旧键，升级期间两种身份都认。
 */
export function isClaimRejected(
  claim: {
    claimKey: string;
    subject: string;
    predicate: string;
    object: string;
    evidence?: readonly { sourcePath: string; startLine: number; endLine: number }[];
    sourcePath?: string;
    startLine?: number;
    endLine?: number;
  },
  events: readonly AdjudicationEvent[],
): boolean {
  const decisions = foldClaimDecisions(events);
  return claimKeyCandidates(claim).some((key) => decisions.rejectedKeys.has(key));
}

function findPayload(events: readonly AdjudicationEvent[], claimKey: string): ClaimPayload | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event || event.targetKey !== claimKey) continue;
    if (event.payload) return event.payload;
  }
  return undefined;
}

export function readClaimDecisions(content: string): ClaimDecisionSummary {
  return foldClaimDecisions(parseAdjudications(content));
}

/**
 * 裁决后用于页面渲染的一行条目。
 * 不额外补标点：页面文本必须与裁决里的 claim.text 逐字一致，
 * 否则重建索引会算出另一个 claimKey，用户的「已接受」会翻回「待裁决」。
 */
export function renderAcceptedClaim(claim: AcceptedClaim): string {
  // 与 renderEntries 同一套编码：反引号路径、] / | 转义都要能 round-trip，
  // 否则重建索引时这条已接受结论会被漏掉（claimKey 对不上）。
  const text = claim.text.replace(/\s*\r?\n\s*/g, ' ');
  return `- ${text}（来源：${encodeCodeSpan(`${claim.sourcePath}:${claim.startLine}`)} · 已接受）\n`;
}

export type ConflictDecision = 'resolve' | 'dismiss' | 'reopen';

export interface ConflictIssuePort {
  listIssues(filter?: { pageKey?: string; status?: LintIssueStatus }): Promise<LintIssueRecord[]>;
  setIssueStatus(id: string, status: LintIssueStatus): Promise<void>;
}

/**
 * 冲突裁决的唯一实现：Web 与 CLI 共用，保证同一条冲突在两端落到同一个终态。
 * 此前 CLI 只写 JSONL 不动 issue 状态、server 立即 setIssueStatus('resolved')，
 * 用户能看到「已裁决」但问题列表里还挂着，或者相反。
 *
 * decision 语义：
 * - resolve：接受胜方、驳回其余成员（由调用方负责成员事件），本函数负责事件与问题收口；
 * - dismiss：把冲突问题静音（不再提示），不动结论；
 * - reopen：把已解决的冲突问题重新打开（defer 事件让抑制失效）。
 */
export interface ConflictClaimRef {
  claimKey: string;
  text: string;
  sourcePath: string;
  startLine: number;
  endLine: number;
  provider: string;
  legacyTargetKeys?: readonly string[];
}

export async function applyConflictDecision(options: {
  events: readonly AdjudicationEvent[];
  pageKey: string;
  conflictKey: string;
  decision: ConflictDecision;
  note?: string;
  store: ConflictIssuePort;
  append: (event: AdjudicationEvent) => Promise<void>;
  /** resolve 时必填：胜方（接受并写入 payload）。 */
  winner?: ConflictClaimRef;
  /** resolve 时必填：全部成员（胜方以外的会被驳回）。 */
  members?: readonly ConflictClaimRef[];
  now?: string;
}): Promise<{ event: AdjudicationEvent; issueUpdated: boolean; rejected: number }> {
  const now = options.now ?? new Date().toISOString();
  const note = options.note ?? '';
  const eventId = (role: string, key: string): string => createHash('sha256')
    .update(['conflict', options.pageKey, options.conflictKey, options.decision, role, key].join('\0'))
    .digest('hex');
  let rejected = 0;
  const claimEvents: AdjudicationEvent[] = [];

  // 1) 成员裁决：接受胜方（带 payload，可重建条目）、驳回其余成员。
  if (options.decision === 'resolve') {
    if (!options.winner || !options.members) {
      throw new Error('冲突裁决缺少胜方或成员列表。');
    }
    const winner = options.winner;
    if (!options.members.some((member) => member.claimKey === winner.claimKey)) {
      throw new Error('冲突裁决胜方不属于成员列表。');
    }
    if (new Set(options.members.map((member) => member.claimKey)).size !== options.members.length) {
      throw new Error('冲突裁决成员列表包含重复结论。');
    }
    claimEvents.push({
      id: eventId('winner', winner.claimKey),
      targetType: 'claim',
      targetKey: winner.claimKey,
      decision: 'accept',
      actor: 'local-user',
      note,
      evidenceSnapshotHash: `${winner.sourcePath}:${winner.startLine}:${winner.endLine}`,
      createdAt: now,
      ...(winner.legacyTargetKeys ? { legacyTargetKeys: [...winner.legacyTargetKeys] } : {}),
      payload: {
        text: winner.text,
        sourcePath: winner.sourcePath,
        startLine: winner.startLine,
        endLine: winner.endLine,
        provider: winner.provider,
      },
    });
    for (const member of options.members) {
      if (member.claimKey === winner.claimKey) continue;
      claimEvents.push({
        id: eventId('member', member.claimKey),
        targetType: 'claim',
        targetKey: member.claimKey,
        decision: 'reject',
        actor: 'local-user',
        note,
        evidenceSnapshotHash: `${member.sourcePath}:${member.startLine}:${member.endLine}`,
        createdAt: now,
        ...(member.legacyTargetKeys ? { legacyTargetKeys: [...member.legacyTargetKeys] } : {}),
      });
      rejected += 1;
    }
  }

  // 2) 问题收口：同一页、证据里带这个冲突键的 CLAIM_CONFLICT。
  const issues = await options.store.listIssues();
  const issue = issues.find(
    (item) =>
      item.ruleId === 'CLAIM_CONFLICT' &&
      item.pageKey === options.pageKey &&
      item.evidence.includes(options.conflictKey),
  );

  const event: AdjudicationEvent = {
    id: eventId('issue', issue?.fingerprint ?? options.conflictKey),
    targetType: 'issue',
    targetKey: issue?.fingerprint ?? options.conflictKey,
    decision: options.decision === 'dismiss' ? 'mute' : options.decision === 'reopen' ? 'defer' : 'resolve',
    actor: 'local-user',
    note,
    evidenceSnapshotHash: evidenceSnapshotHash([
      'CLAIM_CONFLICT',
      options.pageKey,
      '',
      issue?.evidence ?? options.conflictKey,
    ]),
    createdAt: now,
  };
  // 先提交问题事件：若它失败，不能已驳回其他成员而让调用方收到整体失败。
  await options.append(event);
  for (const event of claimEvents) await options.append(event);

  if (!issue) return { event, issueUpdated: false, rejected };
  const status = options.decision === 'resolve' ? 'resolved' : options.decision === 'dismiss' ? 'muted' : 'open';
  try {
    await options.store.setIssueStatus(issue.id, status);
  } catch (error) {
    // 与单条 issue 裁决一致：JSONL 已提交但状态投影失败时必须可重试修复。
    // append 同一事件 ID 的幂等实现可跳过重复事件，只重放状态更新。
    await options.append(event);
    throw error;
  }
  return { event, issueUpdated: issue.status !== status, rejected };
}
