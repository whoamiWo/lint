import type { AdjudicationEvent, ClaimPayload } from './types.js';
import { foldAdjudications, parseAdjudications } from './jsonl.js';

export interface AcceptedClaim extends ClaimPayload {
  claimKey: string;
  acceptedAt: string;
}

export interface ClaimDecisionSummary {
  accepted: AcceptedClaim[];
  rejectedKeys: Set<string>;
}

/**
 * 从裁决事件折叠出 claim 决策。
 * 以最后一条事件为准；accept 必须带 payload 才能重建内容。
 */
export function foldClaimDecisions(events: readonly AdjudicationEvent[]): ClaimDecisionSummary {
  const folded = foldAdjudications(events);
  const accepted: AcceptedClaim[] = [];
  const rejectedKeys = new Set<string>();

  for (const [key, entry] of folded) {
    if (!key.startsWith('claim:')) continue;
    if (entry.decision === 'reject' || entry.decision === 'mute') {
      rejectedKeys.add(entry.targetKey);
      continue;
    }
    if (entry.decision !== 'accept' && entry.decision !== 'merge') continue;
    const payload = findPayload(events, entry.targetKey);
    if (!payload) continue;
    accepted.push({ ...payload, claimKey: entry.targetKey, acceptedAt: entry.createdAt });
  }

  // 同一 claim 只保留一条，避免重复 accept 造成重复条目。
  const unique = new Map<string, AcceptedClaim>();
  for (const claim of accepted) unique.set(claim.claimKey, claim);
  return { accepted: [...unique.values()], rejectedKeys };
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
  return `- ${claim.text}（来源：\`${claim.sourcePath}:${claim.startLine}\` · 已接受）\n`;
}
