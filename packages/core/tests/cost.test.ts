import { describe, expect, it } from 'vitest';
import { estimateCost } from '@lintwiki/core/plan/cost';

describe('预估成本', () => {
  it('本地确定性路径成本恒为 0', () => {
    expect(estimateCost({ provider: 'local-deterministic', inputChars: 100_000 })).toEqual({
      estimatedTokens: 50_000,
      estimatedCostUsd: 0,
      requiresConfirmation: false,
    });
  });

  it('远端路径按字符数估算 token，超过阈值要求确认', () => {
    const result = estimateCost({
      provider: 'openai',
      inputChars: 1000,
      confirmAboveTokens: 100,
      pricePerMillionInputTokens: 0.15,
    });
    expect(result.estimatedTokens).toBe(500);
    expect(result.estimatedCostUsd).toBeCloseTo(0.000075);
    expect(result.requiresConfirmation).toBe(true);
  });
});
