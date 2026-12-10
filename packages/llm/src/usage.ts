/** 远端用量会进入成本计算和 SQLite；拒绝无法安全持久化的数值。 */
export function usageTokens(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`模型响应的 ${field} 用量不是非负安全整数。`);
  }
  return value as number;
}
