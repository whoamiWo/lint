export type LlmProviderName = 'local-deterministic' | 'openai' | 'anthropic' | 'ollama';

export interface ExtractionInput {
  sourcePath: string;
  content: string;
  contentHash: string;
  promptVersion: string;
  model?: string;
}

export interface RawEvidence {
  sourcePath: string;
  startLine: number;
  endLine: number;
  quote: string;
}

export interface RawClaim {
  subject: string;
  predicate: string;
  object: string;
  text: string;
  evidence: RawEvidence[];
  confidence?: number;
}

export interface UsageInfo {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

export interface ExtractionProvenance {
  provider: LlmProviderName;
  model: string | null;
  promptVersion: string;
  inputHash: string;
  sourceHash: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  fallbackFrom?: LlmProviderName;
}

export interface ExtractionResult {
  claims: RawClaim[];
  provenance: ExtractionProvenance;
  usage: UsageInfo;
}

export interface ClaimExtractor {
  readonly provider: LlmProviderName;
  extract(input: ExtractionInput): Promise<ExtractionResult>;
}

export interface HttpClientOptions {
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export interface ProviderConfig {
  provider: LlmProviderName;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  promptVersion?: string;
  timeoutMs?: number;
}
