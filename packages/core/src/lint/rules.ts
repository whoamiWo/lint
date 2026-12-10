export type LintSeverity = 'error' | 'warning' | 'info';

/** L0 确定性、L1 结构启发式、L2 模型语义。只有 L0 会阻断写入。 */
export type LintLayer = 'L0' | 'L1' | 'L2';

export type LintRuleId =
  | 'AUTO_BLOCK_MALFORMED'
  | 'AUTO_BLOCK_CONFLICT'
  | 'LINK_BROKEN'
  | 'BLOCK_BASELINE_MISSING'
  | 'SOURCE_MISSING'
  | 'SOURCE_DELETED'
  | 'PAGE_NOT_COMPILED'
  | 'EMPTY_PAGE'
  | 'CLAIM_CONFLICT'
  | 'CLAIM_LOW_EVIDENCE';

export interface LintRule {
  severity: LintSeverity;
  layer: LintLayer;
  /** 面向用户：发生了什么，不出现规则 ID 或内部概念。 */
  message: string;
  /** 面向用户：下一步怎么做。 */
  hint: string;
}

export const LINT_RULES: Record<LintRuleId, LintRule> = {
  AUTO_BLOCK_MALFORMED: {
    severity: 'error',
    layer: 'L0',
    message: '自动生成区域的标记不完整或顺序有误，这一页暂时无法更新。',
    hint: '请检查开始与结束标记是否成对、key 是否一致，修复后重新预览。',
  },
  AUTO_BLOCK_CONFLICT: {
    severity: 'error',
    layer: 'L0',
    message: '自动生成区域的内容被手动改过，为避免覆盖你的修改，本次未写入。',
    hint: '想保留这次修改：把 sources 里对应的行改成与页面完全一致（含「（来源：…）」后缀、行号不变）后重新预览；想放弃修改：把页面自动区域恢复成上次生成的内容。',
  },
  // 注意：PLAN_STALE 不是 Lint 问题，是 apply 的错误码（errors/codes.ts，409）。
  // 不放在这里，是为了保证「规则表里每个规则都有真实触发入口」。
  LINK_BROKEN: {
    severity: 'error',
    layer: 'L0',
    message: '页面里的链接指向了不存在的页面。',
    hint: '请修正链接目标，或先创建被链接的页面。',
  },
  BLOCK_BASELINE_MISSING: {
    severity: 'warning',
    layer: 'L0',
    message: '这个自动生成的区域没有历史基线，无法判断是否被手动改过。',
    hint: '确认内容无误后，可用"以当前内容为基线"来建立基线。',
  },
  SOURCE_MISSING: {
    severity: 'warning',
    layer: 'L0',
    message: '这条结论没有标注来源，无法追溯。',
    hint: '请为它补上来源（文件名与行号），或从来源重新生成。',
  },
  SOURCE_DELETED: {
    severity: 'warning',
    layer: 'L0',
    message: '这条结论依赖的来源文件已被删除。',
    hint: '请确认该结论是否仍然成立，必要时手动更新或删除。',
  },
  PAGE_NOT_COMPILED: {
    severity: 'warning',
    layer: 'L0',
    message: '来源已经变化，但对应页面还没有更新。',
    hint: '请重新预览并应用变更。',
  },
  EMPTY_PAGE: {
    severity: 'info',
    layer: 'L0',
    message: '这个页面除了标题和自动生成区域之外没有内容。',
    hint: '可以补充人工说明，或检查来源是否为空。',
  },
  CLAIM_CONFLICT: {
    severity: 'warning',
    layer: 'L2',
    message: '这两条结论互相矛盾，需要你决定以哪条为准。',
    hint: '请对照两条结论的来源证据，选择保留、合并或标注为过时。',
  },
  CLAIM_LOW_EVIDENCE: {
    severity: 'info',
    layer: 'L2',
    message: '这条结论的证据较少，可信度有限。',
    hint: '模型未给出置信度或置信度偏低；可以补充来源，或先把它当作线索而不是结论。',
  },
};

export function ruleSeverity(ruleId: LintRuleId): LintSeverity {
  return LINT_RULES[ruleId].severity;
}

export function ruleMessage(ruleId: LintRuleId): string {
  return LINT_RULES[ruleId].message;
}

export function ruleHint(ruleId: LintRuleId): string {
  return LINT_RULES[ruleId].hint;
}

export function ruleLayer(ruleId: LintRuleId): LintLayer {
  return LINT_RULES[ruleId].layer;
}

/** 只有 L0 允许阻断写入；L1/L2 永远不能阻止 apply。 */
export function isBlockingRule(ruleId: LintRuleId): boolean {
  return LINT_RULES[ruleId].layer === 'L0' && LINT_RULES[ruleId].severity === 'error';
}
