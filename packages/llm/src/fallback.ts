import type { ClaimExtractor, ExtractionInput, ExtractionResult } from '@lintwiki/core/ports/llm';
import { ProviderHttpError } from './http.js';

/** 除限流/配额外的 4xx 是配置性问题；429 可降级继续完成离线抽取。 */
function isConfigurationFailure(error: unknown): boolean {
  return error instanceof ProviderHttpError && error.status >= 400 && error.status < 500 && error.status !== 429;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 主模型失败时回退到本地确定性抽取。
 * 必须显式标记 fallbackFrom，不能把降级结果伪装成远端成功。
 * 主因要保留：两条路都失败时，用 cause 带上原始错误，否则只能看到本地失败。
 */
export function withFallback(primary: ClaimExtractor, fallback: ClaimExtractor): ClaimExtractor {
  return {
    provider: primary.provider,
    async extract(input: ExtractionInput): Promise<ExtractionResult> {
      try {
        return await primary.extract(input);
      } catch (error) {
        if (isConfigurationFailure(error)) throw error;
        let result: ExtractionResult;
        try {
          result = await fallback.extract(input);
        } catch (fallbackError) {
          throw new Error(
            `主模型与本地回退均失败。主模型：${messageOf(error)}；本地回退：${messageOf(fallbackError)}`,
            { cause: error },
          );
        }
        return {
          ...result,
          provenance: { ...result.provenance, fallbackFrom: primary.provider },
          claims: result.claims,
        };
      }
    },
  };
}
