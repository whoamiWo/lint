export type AdjudicationDecision = 'accept' | 'reject' | 'merge' | 'defer' | 'mute';

/** accepted claim 的自包含载荷：即使索引被删除也能重建内容。 */
export interface ClaimPayload {
  text: string;
  sourcePath: string;
  startLine: number;
  endLine: number;
  provider?: string;
  model?: string | null;
}

export interface AdjudicationEvent {
  id: string;
  targetType: 'issue' | 'claim' | 'conflict';
  targetKey: string;
  decision: AdjudicationDecision;
  actor: string;
  note: string;
  evidenceSnapshotHash: string;
  createdAt: string;
  /** 仅 claim 类事件使用；让 JSONL 自给自足。 */
  payload?: ClaimPayload;
}

export interface AdjudicationRequest {
  decision: AdjudicationDecision;
  note?: string;
  actor?: string;
}
