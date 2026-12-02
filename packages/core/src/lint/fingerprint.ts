import { createHash } from 'node:crypto';
import type { LintRuleId } from './rules.js';

export interface FingerprintInput {
  ruleId: LintRuleId;
  pageKey: string;
  blockKey: string | null;
  evidence: string;
}

export interface LegacyFingerprintInput extends FingerprintInput {
  line: number;
}

function hash(parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex');
}

/**
 * 稳定指纹：只包含"定位 + 证据"。
 * 不含时间、随机 id、序号或行号：在页面上方插入一行不该让同一问题变成"新问题"，
 * 否则人工忽略（muted）与裁决会被反复推翻，旧记录还会以 open 身份复活。
 */
export function fingerprintIssue(input: FingerprintInput): string {
  return hash([input.ruleId, input.pageKey, input.blockKey ?? '', input.evidence]);
}

/**
 * 旧版指纹（含行号）。
 * 只用于升级过渡：老库里的记录按旧指纹存着，首次同步时凭它把人工裁决迁移到新指纹。
 */
export function legacyFingerprintIssue(input: LegacyFingerprintInput): string {
  return hash([input.ruleId, input.pageKey, input.blockKey ?? '', String(input.line), input.evidence]);
}
