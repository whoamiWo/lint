import type { LlmProviderName, RawEvidence } from '../ports/llm.js';

export interface Evidence {
  sourcePath: string;
  startLine: number;
  endLine: number;
  quote: string;
}

export interface Claim {
  claimKey: string;
  subject: string;
  predicate: string;
  object: string;
  text: string;
  evidence: Evidence[];
  confidence: number | null;
  provider: LlmProviderName;
  sourceHash: string;
}

export interface ClaimConflict {
  conflictKey: string;
  subject: string;
  predicate: string;
  claims: Claim[];
  reason: string;
}

export interface ClaimDrop {
  reason: 'INVALID_SCHEMA' | 'INVALID_PATH' | 'INVALID_LINE' | 'QUOTE_NOT_FOUND' | 'EMPTY_TEXT';
  claim: unknown;
}

export interface NormalizedClaims {
  claims: Claim[];
  dropped: ClaimDrop[];
}

export type { RawEvidence };
