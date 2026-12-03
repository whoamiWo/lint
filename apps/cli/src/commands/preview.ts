import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildPlan, type CompilePlan } from '@lintwiki/core/plan';
import { parseConfig, type LintWikiConfig, LintWikiError } from '@lintwiki/core';
import type { StorePort } from '@lintwiki/core/ports/store';

export async function loadConfigFromWorkspace(cwd: string): Promise<LintWikiConfig> {
  const path = join(cwd, '.lintwiki', 'config.json');
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`未找到配置文件：${path}。请先创建 .lintwiki/config.json。`);
    }
    throw error;
  }
  return parseConfig(parseJsonConfig(raw, path));
}

export interface PreviewCommandOptions {
  cwd: string;
  store: StorePort;
  json?: boolean;
  loadConfig?: (cwd: string) => Promise<LintWikiConfig>;
  out: (text: string) => void;
}

function parseJsonConfig(raw: string, path: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '配置文件不是合法 JSON。', details: { path, reason: String(error) } });
  }
}

/** 人类可读摘要：说明"改多少、在哪、花多少"，不暴露内部结构。 */
export function formatPlanSummary(plan: CompilePlan): string {
  const lines: string[] = [];
  const created = plan.pages.filter((page) => page.action === 'create').length;
  const updated = plan.pages.filter((page) => page.action === 'update').length;
  const conflicts = plan.pages.filter((page) => page.action === 'conflict').length;
  const skipped = plan.pages.filter((page) => page.action === 'skipped').length;

  lines.push(`扫描 ${plan.scanned} 个来源，本次涉及 ${plan.pages.length} 个页面。`);
  lines.push(
    `新建 ${created} · 更新 ${updated} · 冲突 ${conflicts} · 跳过 ${skipped} · 未映射 ${plan.skipped.length}`,
  );
  lines.push(`检查范围：已检查 ${plan.scope.checkedPages} 个页面，未检查 ${plan.scope.uncheckedPages} 个。`);
  lines.push(
    plan.estimate.estimatedCostUsd === 0
      ? `预计成本：0（本地生成，不调用模型），估算 ${plan.estimate.estimatedTokens} tokens。`
      : plan.estimate.estimatedCostUsd === null
        ? `预计成本未知（${plan.estimate.estimatedTokens} tokens），需要先配置模型价格。`
        : `预计成本：$${plan.estimate.estimatedCostUsd.toFixed(4)}（${plan.estimate.estimatedTokens} tokens）` +
          (plan.estimate.requiresConfirmation ? '，需你确认后才会发送。' : '。'),
  );

  for (const page of plan.pages) {
    if (page.action === 'skipped') {
      lines.push(`- 跳过 ${page.pageKey}：${page.reason ?? '未知原因'}`);
      continue;
    }
    if (page.action === 'noop') continue;
    const changedBlocks = page.blocks.filter((block) => block.action !== 'noop');
    const actionLabel = page.action === 'create'
      ? '新建'
      : page.action === 'update'
        ? '更新'
        : page.action === 'source_removed'
          ? '来源已删除，页面保留'
          : '冲突';
    lines.push(
      `- ${actionLabel} ${page.pageKey}` +
        (page.action === 'source_removed'
          ? ''
          : `（${changedBlocks.length} 个区块，+${changedBlocks.reduce((sum, block) => sum + block.diff.added, 0)}` +
            `/-${changedBlocks.reduce((sum, block) => sum + block.diff.removed, 0)} 行）`),
    );
  }
  // 提醒放在最后：它们不影响「改多少」的结论，但每条都是用户必须知道的
  // （条目被截断 = 内容丢了一部分；来源删除但页面保留 = 页面还在但不更新了）。
  if (plan.warnings.length > 0) {
    lines.push('\n需要注意：');
    for (const warning of plan.warnings) lines.push(`- ${warning}`);
  }

  return `${lines.join('\n')}\n`;
}

/** 只读预览：不写 Markdown、不调用模型；仅保存计划快照。 */
export async function runPreviewCommand(options: PreviewCommandOptions): Promise<number> {
  const loadConfig = options.loadConfig ?? loadConfigFromWorkspace;
  const config = await loadConfig(options.cwd);
  const plan = await buildPlan({ config, store: options.store, baseDir: options.cwd });

  options.out(options.json ? `${JSON.stringify(plan, null, 2)}\n` : formatPlanSummary(plan));
  return 0;
}
