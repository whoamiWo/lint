/**
 * 哪些问题规则的 evidence 可以直接给人看。
 *
 * evidence 有两种用途：一部分是给用户定位的（断链目标、条目原文），
 * 另一部分是纯粹的内部指纹（claimKey、冲突哈希），用来让 Lint 抑制稳定。
 * 混在一起展示，用户会看到一长串十六进制；一律不展示，用户又定位不到问题。
 *
 * 这里用白名单：只有明确可读的规则才展示，未知规则一律不展示——
 * 宁可少显示，也不要把内部标识漏到界面上。
 */
const USER_FACING_EVIDENCE = new Set([
  'LINK_BROKEN',
  'SOURCE_MISSING',
  'SOURCE_DELETED',
  'BLOCK_BASELINE_MISSING',
  'AUTO_BLOCK_MALFORMED',
  'PAGE_NOT_COMPILED',
]);

export interface EvidenceView {
  text: string;
}

export function visibleEvidence(issue: { ruleId: string; evidence: string }): EvidenceView | undefined {
  if (!USER_FACING_EVIDENCE.has(issue.ruleId)) return undefined;
  const text = issue.evidence.trim();
  if (text.length === 0) return undefined;
  // 少数规则的 evidence 是内部指纹（unknown_baseline:block:none、conflict:block:hash），
  // ruleId 在可读白名单里不代表 evidence 可读——按形态兜底隐藏。
  if (/^(?:unknown_baseline|conflict):/.test(text)) return undefined;
  return { text };
}
