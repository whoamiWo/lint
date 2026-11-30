import type { ClaimExtractor, ExtractionInput, ExtractionResult } from '@lintwiki/core/ports/llm';

/**
 * 主模型失败时回退到本地确定性抽取。
 * 必须显式标记 fallbackFrom，不能把降级结果伪装成远端成功。
 */
export function withFallback(primary: ClaimExtractor, fallback: ClaimExtractor): ClaimExtractor {
  return {
    provider: primary.provider,
    async extract(input: ExtractionInput): Promise<ExtractionResult> {
      try {
        return await primary.extract(input);
      } catch (error) {
        const result = await fallback.extract(input);
        return {
          ...result,
          provenance: { ...result.provenance, fallbackFrom: primary.provider },
          claims: result.claims,
        };
      }
    },
  };
}
