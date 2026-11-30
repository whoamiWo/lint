import { createHash } from 'node:crypto';
import { extractEntries } from '@lintwiki/core/synth/local-deterministic';
import type { ClaimExtractor, ExtractionInput, ExtractionResult, RawClaim } from '@lintwiki/core/ports/llm';

export class LocalDeterministicExtractor implements ClaimExtractor {
  readonly provider = 'local-deterministic' as const;

  async extract(input: ExtractionInput): Promise<ExtractionResult> {
    const extracted = extractEntries({ relativePath: input.sourcePath, raw: input.content });
    const claims: RawClaim[] = extracted.entries.map((entry) => ({
      subject: extracted.title,
      predicate: 'has_detail',
      object: entry.text,
      text: entry.text,
      evidence: [{ sourcePath: input.sourcePath, startLine: entry.line, endLine: entry.line, quote: entry.text }],
      confidence: 1,
    }));
    const inputHash = createHash('sha256').update(`${input.contentHash}\0${input.promptVersion}`).digest('hex');
    return {
      claims,
      provenance: {
        provider: this.provider,
        model: null,
        promptVersion: input.promptVersion,
        inputHash,
        sourceHash: input.contentHash,
        inputTokens: Math.ceil(input.content.length / 2),
        outputTokens: claims.reduce((sum, claim) => sum + claim.text.length, 0),
        estimatedCostUsd: 0,
      },
      usage: { inputTokens: Math.ceil(input.content.length / 2), outputTokens: claims.length, estimatedCostUsd: 0 },
    };
  }
}
