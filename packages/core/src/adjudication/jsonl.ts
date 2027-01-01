import { createHash } from 'node:crypto';
import type { LintIssueDraft } from '../lint/engine.js';
import type { AdjudicationEvent } from './types.js';
import { isAbsolute } from 'node:path';
import { LintWikiError } from '../errors/codes.js';

/**
 * 裁决真源：追加只写的 JSONL。
 * 不修改历史行；同一 target 以最后一条事件为准。
 */
export function appendAdjudication(existing: string, event: AdjudicationEvent): string {
  const prefix = existing.length === 0 || existing.endsWith('\n') ? existing : `${existing}\n`;
  return `${prefix}${JSON.stringify(event)}\n`;
}

export function parseAdjudications(content: string): AdjudicationEvent[] {
  return parseAdjudicationsDetailed(content).events;
}

/** 会影响裁决、计划或 lint 的读取必须拒绝部分损坏的历史。 */
export function parseAdjudicationsStrict(content: string): AdjudicationEvent[] {
  const parsed = parseAdjudicationsDetailed(content);
  if (parsed.invalidLines.length > 0) {
    throw new LintWikiError('DB_ERROR', {
      detailMessage: `裁决历史第 ${parsed.invalidLines.join('、')} 行损坏，请修复或恢复备份。`,
    });
  }
  return parsed.events;
}

export function parseAdjudicationsDetailed(content: string): { events: AdjudicationEvent[]; invalidLines: number[] } {
  const events: AdjudicationEvent[] = [];
  const invalidLines: number[] = [];
  content.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    let valid = false;
    try {
      const parsed = JSON.parse(trimmed) as Partial<AdjudicationEvent>;
      const targetType = parsed.targetType;
      const decision = parsed.decision;
      if ((targetType !== 'issue' && targetType !== 'claim' && targetType !== 'conflict')
        || typeof parsed.targetKey !== 'string' || parsed.targetKey.length === 0
        || (decision !== 'accept' && decision !== 'reject' && decision !== 'merge' && decision !== 'defer' && decision !== 'mute' && decision !== 'resolve')
        || typeof parsed.id !== 'string' || typeof parsed.actor !== 'string' || typeof parsed.note !== 'string'
        || typeof parsed.evidenceSnapshotHash !== 'string' || typeof parsed.createdAt !== 'string'
        || (parsed.legacyTargetKeys !== undefined && (!Array.isArray(parsed.legacyTargetKeys) ||
          parsed.legacyTargetKeys.some((key) => typeof key !== 'string' || key.trim().length === 0)))
        || !validClaimPayload(parsed.payload)) {
        invalidLines.push(index + 1);
        return;
      }
      valid = true;
      events.push(parsed as AdjudicationEvent);
    } catch {
      // 单行损坏不应导致整份裁决历史不可用，但读取 API 可选择显示诊断。
      invalidLines.push(index + 1);
      return;
    }
    if (!valid) invalidLines.push(index + 1);
  });
  return { events, invalidLines };
}

function validClaimPayload(payload: AdjudicationEvent['payload']): boolean {
  if (payload === undefined) return true;
  if (typeof payload !== 'object' || payload === null) return false;
  return typeof payload.text === 'string' && payload.text.length > 0 &&
    typeof payload.sourcePath === 'string' && payload.sourcePath.length > 0 &&
    !isAbsolute(payload.sourcePath) && !/^[A-Za-z]:/.test(payload.sourcePath) &&
    !payload.sourcePath.split(/[\\/]/).includes('..') &&
    Number.isSafeInteger(payload.startLine) && payload.startLine >= 1 &&
    Number.isSafeInteger(payload.endLine) && payload.endLine >= payload.startLine &&
    (payload.provider === undefined || typeof payload.provider === 'string') &&
    (payload.model === undefined || payload.model === null || typeof payload.model === 'string');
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

/**
 * reject/mute/accept/merge 在证据未变化时抑制同一问题的重新出现。
 * 快照哈希与指纹一样不含行号：页面上方插入一行不该推翻人工裁决。
 * 升级过渡：旧事件按旧指纹（含行号）记录，这里按旧公式再查一次。
 */
export type FoldedAdjudications = ReturnType<typeof foldAdjudications>;

export function isIssueSuppressedByFold(
  issue: Pick<LintIssueDraft, 'fingerprint' | 'ruleId' | 'pageKey' | 'blockKey' | 'line' | 'evidence'> & { legacyFingerprint?: string },
  folded: FoldedAdjudications,
): boolean {
  const match = folded.get(`issue:${issue.fingerprint}`);
  const snapshot = evidenceSnapshotHash([
    issue.ruleId,
    issue.pageKey,
    issue.blockKey ?? '',
    issue.evidence,
  ]);
  if (match) {
    if (match.decision === 'defer') return false;
    if (match.evidenceChanged(snapshot)) return false;
    return match.decision === 'mute' || match.decision === 'reject' || match.decision === 'accept' || match.decision === 'merge';
  }
  if (issue.legacyFingerprint !== undefined) {
    const legacy = folded.get(`issue:${issue.legacyFingerprint}`);
    if (!legacy) return false;
    if (legacy.decision === 'defer') return false;
    const legacySnapshot = evidenceSnapshotHash([
      issue.ruleId,
      issue.pageKey,
      issue.blockKey ?? '',
      String(issue.line),
      issue.evidence,
    ]);
    if (legacy.evidenceChanged(legacySnapshot)) return false;
    return legacy.decision === 'mute' || legacy.decision === 'reject' || legacy.decision === 'accept' || legacy.decision === 'merge';
  }
  return false;
}

export function isIssueSuppressed(issue: Pick<LintIssueDraft, 'fingerprint' | 'ruleId' | 'pageKey' | 'blockKey' | 'line' | 'evidence'> & { legacyFingerprint?: string }, events: readonly AdjudicationEvent[]): boolean {
  return isIssueSuppressedByFold(issue, foldAdjudications(events));
}
