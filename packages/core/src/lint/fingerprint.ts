import { createHash } from 'node:crypto';
import type { LintRuleId } from './rules.js';

export interface FingerprintInput {
  ruleId: LintRuleId;
  pageKey: string;
  blockKey: string | null;
  line: number;
  evidence: string;
}

/**
 * 稳定指纹：只包含"定位 + 证据"。
 * 不含时间、随机 id 或序号，保证跨运行可复现，从而支持去重与静默继承。
 */
export function fingerprintIssue(input: FingerprintInput): string {
  const parts = [
    input.ruleId,
    input.pageKey,
    input.blockKey ?? '',
    String(input.line),
    input.evidence,
  ];
  return createHash('sha256').update(parts.join('\u0000')).digest('hex');
}
