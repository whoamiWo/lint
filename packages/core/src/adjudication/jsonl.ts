import { createHash } from 'node:crypto';
import type { LintIssueDraft } from '../lint/engine.js';
import type { AdjudicationEvent } from './types.js';

/**
 * 裁决真源：追加只写的 JSONL。
 * 不修改历史行；同一 target 以最后一条事件为准。
 */
export function appendAdjudication(existing: string, event: AdjudicationEvent): string {
  const prefix = existing.length === 0 || existing.endsWith('\n') ? existing : `${existing}\n`;
  return `${prefix}${JSON.stringify(event)}\n`;
}

export function parseAdjudications(content: string): AdjudicationEvent[] {
  const events: AdjudicationEvent[] = [];
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const parsed = JSON.parse(trimmed) as AdjudicationEvent;
      if (typeof parsed.targetKey === 'string' && typeof parsed.decision === 'string') events.push(parsed);
    } catch {
      // 单行损坏不应导致整份裁决历史不可用。
    }
  }
  return events;
}

export interface FoldedAdjudication {
  targetType: AdjudicationEvent['targetType'];
  targetKey: string;
  decision: AdjudicationEvent['decision'];
  note: string;
  actor: string;
  eventId: string;
  createdAt: string;
  evidenceSnapshotHash: string;
  evidenceChanged: (currentHash: string) => boolean;
}

export function foldAdjudications(events: readonly AdjudicationEvent[]): Map<string, FoldedAdjudication> {
  const folded = new Map<string, FoldedAdjudication>();
  for (const event of events) {
    folded.set(`${event.targetType}:${event.targetKey}`, {
      targetType: event.targetType,
      targetKey: event.targetKey,
      decision: event.decision,
      note: event.note,
      actor: event.actor,
      eventId: event.id,
      createdAt: event.createdAt,
      evidenceSnapshotHash: event.evidenceSnapshotHash,
      evidenceChanged: (currentHash: string) => currentHash !== event.evidenceSnapshotHash,
    });
  }
  return folded;
}

/** 证据快照哈希：用于判断"裁决之后证据是否变化"，变化时重新打开问题。 */
export function evidenceSnapshotHash(parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex');
}

/** reject/mute/accept/merge 在证据未变化时抑制同一问题的重新出现。 */
export function isIssueSuppressed(issue: Pick<LintIssueDraft, 'fingerprint' | 'ruleId' | 'pageKey' | 'blockKey' | 'line' | 'evidence'>, events: readonly AdjudicationEvent[]): boolean {
  const folded = foldAdjudications(events).get(`issue:${issue.fingerprint}`);
  if (!folded || folded.decision === 'defer') return false;
  if (folded.evidenceChanged(evidenceSnapshotHash([
    issue.ruleId,
    issue.pageKey,
    issue.blockKey ?? '',
    String(issue.line),
    issue.evidence,
  ]))) return false;
  return folded.decision === 'mute' || folded.decision === 'reject' || folded.decision === 'accept' || folded.decision === 'merge';
}
