/** 问题类型的人话标签：用户可见文案不出现内部规则 ID。 */
const RULE_LABELS: Record<string, string> = {
  AUTO_BLOCK_MALFORMED: '区域标记有误',
  AUTO_BLOCK_CONFLICT: '内容有手动修改',
  LINK_BROKEN: '链接失效',
  BLOCK_BASELINE_MISSING: '缺少历史基线',
  SOURCE_MISSING: '缺少来源标注',
  SOURCE_DELETED: '来源已被删除',
  PAGE_NOT_COMPILED: '页面待更新',
  EMPTY_PAGE: '页面内容为空',
  CLAIM_CONFLICT: '结论互相矛盾',
  CLAIM_LOW_EVIDENCE: '证据较少',
};

export function issueKindLabel(ruleId: string): string {
  return RULE_LABELS[ruleId] ?? '待检查项';
}
