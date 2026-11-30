export interface BlockProvenance {
  provider: string;
  model: string | null;
  promptVersion: string;
  inputHash: string;
  sourceHashes: Record<string, string>;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  generatedAt: string;
}
