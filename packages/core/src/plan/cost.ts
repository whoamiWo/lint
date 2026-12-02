import type { LintWikiConfig, ProviderName } from '../config/schema.js';
import { pricingFor } from '../ports/llm.js';

export { MODEL_PRICING, pricingFor } from '../ports/llm.js';
export type { ModelPricing } from '../ports/llm.js';

export interface CostInput {
  provider: ProviderName;
  inputChars: number;
  confirmAboveTokens?: number;
  /** 每百万输入 token 的美元单价；未提供则按内置表。 */
  pricePerMillionInputTokens?: number;
  /** 已确定模型时可给出更准的单价；缺省按厂商默认。 */
  model?: string;
}

export interface CostEstimate {
  estimatedTokens: number;
  estimatedCostUsd: number | null;
  requiresConfirmation: boolean;
}

/** 中文约 1.5–2 字符/token；取 2 作保守估算，宁可高估也不漏报。 */
const CHARS_PER_TOKEN = 2;

export function estimateCost(input: CostInput): CostEstimate {
  const estimatedTokens = Math.ceil(Math.max(0, input.inputChars) / CHARS_PER_TOKEN);
  // plan 阶段输出量未知，只按输入价预估下限；真实成本在 extract 落库时按双价结算。
  const price = input.pricePerMillionInputTokens ?? pricingFor(input.provider, input.model).input;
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
