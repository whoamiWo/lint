/**
 * 计划展示用的纯逻辑：错误码翻人话、应用结果转提示。
 * 放在组件之外，便于在没有 DOM 的测试里覆盖。
 */

const PAGE_ACTION_LABEL: Record<string, string> = {
  create: '新建',
  update: '更新',
  noop: '无变化',
  conflict: '有冲突',
  skipped: '已跳过',
  source_removed: '来源已删除',
};

const BLOCK_ACTION_LABEL: Record<string, string> = {
  create: '新建区块',
  write: '更新区块',
  noop: '无变化',
  conflict: '手动改过，不覆盖',
  unknown_baseline: '缺少基线',
  missing: '区块缺失',
  malformed: '标记损坏',
};

/** 来源级跳过原因（build-plan 的 skipped[].reason）。 */
const SKIPPED_REASON_LABEL: Record<string, string> = {
  unmapped: '未配置页面映射',
  invalid_page_key: '页面标识不合法',
  block_malformed: '区块标记损坏',
  not_managed: '不是自动生成的页面',
  page_key_collision: '页面标识与另一个来源只差大小写（会写到同一个文件）',
};

/** 页面级 reason（build-plan 的 page.reason）：为什么这一页没写。 */
const PAGE_REASON_LABEL: Record<string, string> = {
  unknown_baseline: '区块缺少基线，已跳过这一页',
  conflict: '区块被手动改过，已跳过这一页',
  source_deleted_page_preserved: '来源文件已删除，页面保留不覆盖',
  ...SKIPPED_REASON_LABEL,
};

export function pageReasonLabel(reason: string): string {
  return PAGE_REASON_LABEL[reason] ?? reason;
}

export function pageActionLabel(action: string): string {
  return PAGE_ACTION_LABEL[action] ?? action;
}

export function blockActionLabel(action: string): string {
  return BLOCK_ACTION_LABEL[action] ?? action;
}

export function skippedReasonLabel(reason: string): string {
  return SKIPPED_REASON_LABEL[reason] ?? reason;
}

export interface ApplyResultView {
  indexUpdated?: boolean;
  lintUpdated?: boolean;
  requiresDoctor?: boolean;
  partialFailure?: { stage?: string; message?: string };
}

/**
 * 把 apply 的返回值翻译成一句界面提示；全部成功返回 null。
 * apply 的 HTTP 200 不等于全部完成：阶段 B（索引）或 C（全库 Lint）失败时
 * 仍返回 200 + partialFailure，界面若丢掉返回值，用户会以为一切正常。
 */
export function applyOutcomeNotice(result: ApplyResultView): string | null {
  const partial = result.partialFailure;
  if (partial) {
    const stage = partial.stage === 'index' ? '更新索引' : '重新检查问题';
    const reason = partial.message && partial.message.length > 0 ? partial.message : '原因未知';
    const doctor = result.requiresDoctor === true ? '请运行 doctor 查看未收口的运行记录。' : '';
    return `页面已写入，但${stage}未完成：${reason}${doctor}`;
  }
  if (result.requiresDoctor === true) {
    return '页面已写入，但有未收口的运行记录；请运行 doctor 确认没有残留。';
  }
  return null;
}
