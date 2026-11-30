import { createHash } from 'node:crypto';
import type { ClaimExtractor, ExtractionInput, ExtractionResult, HttpClientOptions, LlmProviderName, RawClaim } from '@lintwiki/core/ports/llm';
import { RawClaimsResponseSchema } from '@lintwiki/core/claims/schema';
import { postJson, parseStructuredContent } from './http.js';

export interface RemoteExtractorOptions extends HttpClientOptions {
  apiKey?: string;
  baseUrl: string;
  model: string;
  provider: Exclude<LlmProviderName, 'local-deterministic'>;
  pricePerMillionInputTokens?: number;
}

export abstract class RemoteExtractor implements ClaimExtractor {
  readonly provider: Exclude<LlmProviderName, 'local-deterministic'>;
  protected readonly options: RemoteExtractorOptions;

  constructor(options: RemoteExtractorOptions) {
    this.provider = options.provider;
    this.options = options;
  }

  protected abstract request(input: ExtractionInput): Promise<{ content: string; inputTokens?: number; outputTokens?: number }>;

  async extract(input: ExtractionInput): Promise<ExtractionResult> {
    const response = await this.request(input);
    let parsed: unknown;
    try { parsed = parseStructuredContent(response.content); } catch { throw new Error('模型返回内容无法解析为 JSON。'); }
    const validated = RawClaimsResponseSchema.parse(parsed);
    const inputTokens = response.inputTokens ?? Math.ceil(input.content.length / 2);
    const outputTokens = response.outputTokens ?? Math.ceil(response.content.length / 2);
    const price = this.options.pricePerMillionInputTokens ?? (this.provider === 'anthropic' ? 0.8 : 0.15);
    const inputHash = createHash('sha256').update(`${input.contentHash}\0${input.promptVersion}\0${this.options.model}`).digest('hex');
    return {
      claims: validated.claims as RawClaim[],
      provenance: {
        provider: this.provider,
        model: this.options.model,
        promptVersion: input.promptVersion,
        inputHash,
        sourceHash: input.contentHash,
        inputTokens,
        outputTokens,
        estimatedCostUsd: inputTokens / 1_000_000 * price,
      },
      usage: { inputTokens, outputTokens, estimatedCostUsd: inputTokens / 1_000_000 * price },
    };
  }

  protected prompt(input: ExtractionInput): string {
    return `请从以下 Markdown 中抽取有证据的原子主张。只返回 JSON：{"claims":[{"subject":"...","predicate":"...","object":"...","text":"...","evidence":[{"sourcePath":"${input.sourcePath}","startLine":1,"endLine":1,"quote":"..."}]}]}\n\n${input.content}`;
  }
}
