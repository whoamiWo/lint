// 'resolve'：问题级事件的「已解决」收口（issue 状态同步置为 resolved），
// 与 'mute'（忽略）/'defer'（搁置）语义不同，不能互相替代。
export type AdjudicationDecision = 'accept' | 'reject' | 'merge' | 'defer' | 'mute' | 'resolve';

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
  /** 升级前同一结论的旧 claimKey；读取时与 targetKey 视为同一身份。 */
  legacyTargetKeys?: string[];
}

export interface AdjudicationRequest {
  decision: AdjudicationDecision;
  note?: string;
  actor?: string;
}
