import { applyPlan } from '@lintwiki/core/apply/apply-plan';
import type { LintWikiConfig } from '@lintwiki/core';
import type { LintIssueRecord, StorePort } from '@lintwiki/core/ports/store';
import { loadConfigFromWorkspace } from './preview.js';

export interface ApplyCommandOptions {
  cwd: string;
  store: StorePort;
  planId?: string;
  json?: boolean;
  loadConfig?: (cwd: string) => Promise<LintWikiConfig>;
  out: (text: string) => void;
}

const SEVERITY_LABEL: Record<LintIssueRecord['severity'], string> = {
  error: '需处理',
  warning: '建议处理',
  info: '提示',
};

export function formatIssue(issue: LintIssueRecord): string {
  const where = issue.blockKey ? `${issue.pageKey} · ${issue.blockKey}` : issue.pageKey;
  return `[${SEVERITY_LABEL[issue.severity]}] ${where}:${issue.line} — ${issue.message}\n  处理建议：${issue.hint}\n`;
}

/** 应用指定计划；未指定时使用最近一次预览的计划。 */
export async function runApplyCommand(options: ApplyCommandOptions): Promise<number> {
  const loadConfig = options.loadConfig ?? loadConfigFromWorkspace;
  const config = await loadConfig(options.cwd);

  let planId = options.planId;
  if (!planId) {
    const plans = await options.store.listPlans(1);
    const latest = plans[0];
    if (!latest) {
      options.out('还没有可应用的变更。请先运行 preview 查看将要修改的内容。\n');
      return 0;
    }
    planId = latest.id;
  }

  const result = await applyPlan({ config, store: options.store, planId, baseDir: options.cwd });

  if (options.json) {
    options.out(`${JSON.stringify(result, null, 2)}\n`);
    return result.requiresDoctor ? 1 : 0;
  }

  if (result.requiresDoctor) {
    options.out(
      `文件已写入 ${result.writtenFiles.length} 个，但${result.indexUpdated ? 'Lint' : '索引'}尚未完成。\n` +
        (result.runId
          ? `请运行 doctor --root <工作区> --run ${result.runId} --recover；不要直接重复 apply。\n`
          : '请重新运行 preview 后再试。\n'),
    );
    if (result.partialFailure) options.out(`失败阶段：${result.partialFailure.stage}，${result.partialFailure.message}\n`);
    return 1;
  }

  options.out(
    result.writtenFiles.length === 0
      ? '没有写入任何文件（变更都不需要写入或已跳过）。\n'
      : `已更新 ${result.writtenFiles.length} 个页面：\n${result.writtenFiles.map((file) => `- ${file}`).join('\n')}\n`,
  );
  if (result.skippedPages.length > 0) {
    options.out(
      `跳过 ${result.skippedPages.length} 个页面（需要你确认或手动处理）：\n` +
        result.skippedPages.map((page) => `- ${page.pageKey}：${page.reason}`).join('\n') +
        '\n',
    );
  }
  options.out(
    `体检结果：新增 ${result.issues.created} 条，重新打开 ${result.issues.reopened} 条，已解决 ${result.issues.resolved} 条。\n`,
  );

  const open = await options.store.listIssues({ status: 'open' });
  if (open.length > 0) {
    options.out(`\n待处理问题 ${open.length} 条：\n`);
    for (const issue of open) options.out(formatIssue(issue));
    // 退出码：只有 Error 级才表示“需要你处理”；Warning/Info 仍算成功。
    return open.some((issue) => issue.severity === 'error') ? 1 : 0;
  }
  return 0;
}

export interface IssuesCommandOptions {
  store: StorePort;
  json?: boolean;
  out: (text: string) => void;
}

export async function runIssuesCommand(options: IssuesCommandOptions): Promise<number> {
  const issues = await options.store.listIssues();
  if (options.json) {
    options.out(`${JSON.stringify(issues, null, 2)}\n`);
    return issues.some((issue) => issue.severity === 'error' && issue.status === 'open') ? 1 : 0;
  }
  if (issues.length === 0) {
    options.out('没有发现任何问题。\n');
    return 0;
  }

  const open = issues.filter((issue) => issue.status === 'open');
  const muted = issues.filter((issue) => issue.status === 'muted');
  const resolved = issues.filter((issue) => issue.status === 'resolved');
  options.out(`问题总数 ${issues.length}：待处理 ${open.length} · 已静默 ${muted.length} · 已解决 ${resolved.length}\n`);
  for (const issue of open) options.out(formatIssue(issue));
  return open.some((issue) => issue.severity === 'error') ? 1 : 0;
}
