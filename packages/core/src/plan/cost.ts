import type { LintWikiConfig, ProviderName } from '../config/schema.js';

export interface CostInput {
  provider: ProviderName;
  inputChars: number;
  confirmAboveTokens?: number;
  /** 每百万输入 token 的美元单价；未提供则按内置表。 */
  pricePerMillionInputTokens?: number;
}

export interface CostEstimate {
  estimatedTokens: number;
  estimatedCostUsd: number | null;
  requiresConfirmation: boolean;
}

/** 中文约 1.5–2 字符/token；取 2 作保守估算，宁可高估也不漏报。 */
const CHARS_PER_TOKEN = 2;const DEFAULT_PRICE_PER_MILLION: Record<ProviderName, number> = {
  'local-deterministic': 0,
  openai: 0.15,
  anthropic: 0.8,
  ollama: 0,
};

export function estimateCost(input: CostInput): CostEstimate {
  const estimatedTokens = Math.ceil(Math.max(0, input.inputChars) / CHARS_PER_TOKEN);
  const price = input.pricePerMillionInputTokens ?? DEFAULT_PRICE_PER_MILLION[input.provider];
  const estimatedCostUsd = price === 0 ? 0 : (estimatedTokens / 1_000_000) * price;
  const threshold = input.confirmAboveTokens ?? Number.POSITIVE_INFINITY;
  return {
    estimatedTokens,
    estimatedCostUsd,
    requiresConfirmation: estimatedTokens > threshold,
  };
}

export function resolveCostOptions(config: LintWikiConfig): CostInput {
  return {
    provider: config.providers.default,
    inputChars: 0,
    confirmAboveTokens: config.batch.confirmAboveTokens,
  };
}
