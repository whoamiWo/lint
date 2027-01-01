import { createHash } from 'node:crypto';
import type { ClaimExtractor, ExtractionInput, ExtractionResult, HttpClientOptions, LlmProviderName, RawClaim } from '@lintwiki/core/ports/llm';
import { RawClaimsResponseSchema } from '@lintwiki/core/claims/schema';
import { pricingFor } from '@lintwiki/core/ports/llm';
import { LintWikiError } from '@lintwiki/core/errors/codes';
import { postJson, parseStructuredContent } from './http.js';

export interface RemoteExtractorOptions extends HttpClientOptions {
  apiKey?: string;
  baseUrl: string;
  model: string;
  provider: Exclude<LlmProviderName, 'local-deterministic'>;
  pricePerMillionInputTokens?: number;
  /** 每百万输出 token 的美元单价；未提供则按模型单价表。 */
  pricePerMillionOutputTokens?: number;
}

export abstract class RemoteExtractor implements ClaimExtractor {
  readonly provider: Exclude<LlmProviderName, 'local-deterministic'>;
  protected readonly options: RemoteExtractorOptions;

  constructor(options: RemoteExtractorOptions) {
    this.provider = options.provider;
    this.options = options;
  }

  protected abstract request(input: ExtractionInput): Promise<{ content: string; inputTokens?: number; outputTokens?: number }>;

  protected modelFor(input: ExtractionInput): string {
    return input.model ?? this.options.model;
  }

  async extract(input: ExtractionInput): Promise<ExtractionResult> {
    const response = await this.request(input);
    let parsed: unknown;
    try {
      parsed = parseStructuredContent(response.content);
    } catch (cause) {
      throw new LintWikiError('MODEL_UNAVAILABLE', {
        cause,
        detailMessage: '模型返回内容无法解析为 JSON。',
        details: { reason: '模型返回内容无法解析为 JSON。' },
      });
    }
    const checked = RawClaimsResponseSchema.safeParse(parsed);
    if (!checked.success) {
      throw new LintWikiError('MODEL_UNAVAILABLE', {
        cause: checked.error,
        detailMessage: '模型返回内容缺少合法的 claims 结构。',
        details: { reason: '模型返回内容缺少合法的 claims 结构。' },
      });
    }
    const validated = checked.data;
    const inputTokens = response.inputTokens ?? Math.ceil(input.content.length / 2);
    const outputTokens = response.outputTokens ?? Math.ceil(response.content.length / 2);
    const model = this.modelFor(input);
    const pricing = pricingFor(this.provider, model);
    const inputPrice = this.options.pricePerMillionInputTokens ?? pricing.input;
    const outputPrice = this.options.pricePerMillionOutputTokens ?? pricing.output;
    const estimatedCostUsd = (inputTokens / 1_000_000) * inputPrice + (outputTokens / 1_000_000) * outputPrice;
    const inputHash = createHash('sha256').update(`${input.contentHash}\0${input.promptVersion}\0${model}`).digest('hex');
    return {
      claims: validated.claims as RawClaim[],
      provenance: {
        provider: this.provider,
        model,
        promptVersion: input.promptVersion,
        inputHash,
        sourceHash: input.contentHash,
        inputTokens,
        outputTokens,
        estimatedCostUsd,
      },
      usage: { inputTokens, outputTokens, estimatedCostUsd },
    };
  }

  protected prompt(input: ExtractionInput): string {
    return `请从以下 Markdown 中抽取有证据的原子主张。只返回 JSON：{"claims":[{"subject":"...","predicate":"...","object":"...","text":"...","evidence":[{"sourcePath":"${input.sourcePath}","startLine":1,"endLine":1,"quote":"..."}]}]}\n\n${input.content}`;
  }
}
