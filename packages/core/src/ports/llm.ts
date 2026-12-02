export type LlmProviderName = 'local-deterministic' | 'openai' | 'anthropic' | 'ollama';

/** 每百万 token 的美元单价。输入/输出分开：厂商输出价通常是输入的 3–5 倍。 */
export interface ModelPricing {
  input: number;
  output: number;
}

/**
 * 内置单价表（按模型名前缀匹配，命中不到用厂商默认）。
 * 本地模型（ollama、本地确定性抽取）恒为 0：成本表与 plan 预估必须一致，
 * 否则一处显示免费、另一处却在落库里记账。
 * 放在 ports 层是因为 plan 预估与 llm 适配层必须共用同一张表，
 * 而适配层只允许依赖 core 的 ports/claims/synth。
 */
export const MODEL_PRICING: Record<LlmProviderName, Record<string, ModelPricing>> = {
  'local-deterministic': { '': { input: 0, output: 0 } },
  ollama: { '': { input: 0, output: 0 } },
  openai: {
    'gpt-4o-mini': { input: 0.15, output: 0.6 },
    'gpt-4o': { input: 2.5, output: 10 },
    '': { input: 0.15, output: 0.6 },
  },
  anthropic: {
    'claude-3-5-haiku': { input: 0.8, output: 4 },
    'claude-sonnet': { input: 3, output: 15 },
    'claude-opus': { input: 15, output: 75 },
    '': { input: 0.8, output: 4 },
  },
};

/**
 * 取某 provider/model 的单价。
 * 匹配规则：模型名按表内键做前缀匹配，取最长的命中；没有命中回落厂商默认。
 */
export function pricingFor(provider: LlmProviderName, model?: string): ModelPricing {
  const table = MODEL_PRICING[provider];
  let best: ModelPricing = table['']!;
  let bestLength = 0;
  if (model) {
    for (const [prefix, pricing] of Object.entries(table)) {
      if (prefix.length > bestLength && model.startsWith(prefix)) {
        best = pricing;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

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
