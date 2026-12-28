/** 诊断面板纯逻辑：把 runs 表记录与状态计数翻译成用户看得懂的句子。 */
export interface RecentRunView {
  id: string;
  mode: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  summary?: Record<string, unknown>;
}

export function runStatusLabel(status: string): string {
  if (status === 'success') return '已完成';
  if (status === 'failed') return '失败';
  if (status === 'running') return '进行中';
  return status;
}

export function runModeLabel(mode: string, summary?: Record<string, unknown>): string {
  if (summary?.kind === 'undo') return '撤销上一次应用';
  if (mode === 'apply') return '应用变更';
  if (mode === 'scan') return '扫描来源';
  if (mode === 'plan') return '生成预览';
  return mode;
}

export function runSummaryText(run: RecentRunView): string {
  const summary = run.summary ?? {};
  if (summary.kind === 'undo' && typeof summary.undoneFiles === 'number') return `回退了 ${summary.undoneFiles} 个页面`;
  if (typeof summary.writtenFiles === 'number') return `写入 ${summary.writtenFiles} 个页面`;
  if (typeof summary.message === 'string' && summary.message.length > 0) return summary.message;
  return '';
}

export interface DiagnosticsInput {
  totals?: Record<string, unknown>;
  counts?: Record<string, unknown>;
  recentRuns?: unknown[];
  undoAvailable: boolean;
  recoveryCount: number;
}

export function diagnosticHints(input: DiagnosticsInput): string[] {
  const hints: string[] = [];
  const muted = typeof input.totals?.muted === 'number' ? input.totals.muted : 0;
  if (muted > 0) hints.push(`有 ${muted} 条问题被设为「不再提示」，界面默认隐藏它们。`);
  if (input.recoveryCount > 0) hints.push(`有 ${input.recoveryCount} 条未完成或待处理的运行记录，可在下方恢复记录里处理。`);
  if (input.undoAvailable) hints.push('上一次应用仍在可撤销窗口内：点击工具栏「撤销上次应用」可回退（仅限应用后未手改的页面）。');
  hints.push('打开来源定位到行：若系统环境变量 LINTWIKI_EDITOR 设为 code 或 cursor（VS Code / Cursor 命令行工具），可直接跳到对应行；未配置时回退系统默认程序打开文件，并在提示中给出「文件:行号」。');
  return hints;
}
