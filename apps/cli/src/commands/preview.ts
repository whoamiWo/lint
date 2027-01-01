import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildPlan, type CompilePlan } from '@lintwiki/core/plan';
import { LintWikiError, parseConfigText, type LintWikiConfig } from '@lintwiki/core';
import type { StorePort } from '@lintwiki/core/ports/store';

export async function loadConfigFromWorkspace(cwd: string): Promise<LintWikiConfig> {
  const path = join(cwd, '.lintwiki', 'config.json');
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      // 只说「请先创建」等于把用户推回文档；最小可用内容直接给出来。
      throw new LintWikiError('CONFIG_INVALID', { detailMessage: '未找到配置文件，请先创建 .lintwiki/config.json（内容如 {"sources": "sources", "wiki": "wiki"}）。', details: { configPath: path } });
    }
    throw error;
  }
  return parseConfigText(raw, path);
}

export interface PlanSummaryHints {
  /** 当前配置的映射方式：解释「未映射」必须知道它，否则只能给出与该配置无关的建议。 */
  pageMapping?: { strategy: string; frontmatterKey: string };
}

const MAX_LISTED_SKIPS = 5;

function listPaths(paths: readonly string[]): string[] {
  const lines = paths.slice(0, MAX_LISTED_SKIPS).map((path) => `- ${path}`);
  const rest = paths.length - MAX_LISTED_SKIPS;
  if (rest > 0) lines.push(`- 另有 ${rest} 个未列出`);
  return lines;
}

/** 未映射的示例 key：直接用第一个文件名，用户能照着改。 */
function sampleKey(path: string): string {
  const withoutExtension = path.replace(/\.md$/i, '');
  const segments = withoutExtension.split('/');
  return segments[segments.length - 1] ?? withoutExtension;
}

/**
 * 解释被跳过的来源。只打印与该配置有关的改法：
 * 默认策略是 frontmatter，所以「什么都没生成」最常见的原因就是缺字段。
 */
export function describeSkipped(
  skipped: readonly { path: string; reason: string }[],
  hints: PlanSummaryHints = {},
): string[] {
  const groups = new Map<string, string[]>();
  for (const item of skipped) {
    groups.set(item.reason, [...(groups.get(item.reason) ?? []), item.path]);
  }
  const lines: string[] = [];
  const strategy = hints.pageMapping?.strategy;
  const frontmatterKey = hints.pageMapping?.frontmatterKey ?? 'wiki_page';

  const unmapped = groups.get('unmapped');
  if (unmapped !== undefined) {
    lines.push(`\n未映射 ${unmapped.length} 个来源（不会生成页面）：`);
    lines.push(...listPaths(unmapped));
    if (strategy === 'explicit') {
      lines.push('原因：当前只认 pageMapping.explicit 里登记的路径，这些来源没有登记。');
      lines.push('改法（在 .lintwiki/config.json 的 pageMapping.explicit 里加上）：');
      lines.push(`  "explicit": { "${unmapped[0]}": "你的页面key" }`);
    } else if (strategy === 'directory') {
      lines.push('原因：文件路径无法转成合法的页面 key。');
      lines.push('改法：重命名文件或目录，只用中英文、数字、连字符与斜杠（不能含 ..、盘符或反斜杠）。');
    } else {
      lines.push(`原因：当前按 frontmatter 取页面 key（字段 ${frontmatterKey}），这些文件没有该字段。`);
      lines.push('改法 1（在每个文件开头加）：');
      lines.push('  ---');
      lines.push(`  ${frontmatterKey}: ${sampleKey(unmapped[0] ?? '')}`);
      lines.push('  ---');
      lines.push('改法 2（在 .lintwiki/config.json 里改为按目录映射）：');
      lines.push('  "pageMapping": { "strategy": "directory" }');
    }
  }

  const invalidKey = groups.get('invalid_page_key');
  if (invalidKey !== undefined) {
    lines.push(`\n页面 key 不合法 ${invalidKey.length} 个（不会生成页面）：`);
    lines.push(...listPaths(invalidKey));
    lines.push(`原因：frontmatter 里的 ${frontmatterKey} 必须是相对路径形式。`);
    lines.push('不能以 / 或 \\ 开头，不能含盘符、.. 或反斜杠。');
    lines.push('改法：改成例如 notes/cache 这样的相对 key。');
  }

  const readError = groups.get('read_error');
  if (readError !== undefined) {
    lines.push(`\n读取失败 ${readError.length} 个来源（不会生成页面）：`);
    lines.push(...listPaths(readError));
    lines.push('原因：文件无法按 UTF-8 读取，或没有读取权限。');
    lines.push('改法：检查文件编码与权限后重试。');
  }

  return lines;
}

export interface PreviewCommandOptions {
  cwd: string;
  store: StorePort;
  json?: boolean;
  loadConfig?: (cwd: string) => Promise<LintWikiConfig>;
  out: (text: string) => void;
}

/** 人类可读摘要：说明"改多少、在哪、花多少"，不暴露内部结构。 */
export function formatPlanSummary(plan: CompilePlan, hints: PlanSummaryHints = {}): string {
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
  // 被跳过的来源必须在「改多少」之后立刻解释，否则用户只会看到一个数字：
  // 放了文件却零页面，是普通用户第一次使用最容易卡住的地方。
  if (plan.skipped.length > 0) lines.push(...describeSkipped(plan.skipped, hints));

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

  options.out(
    options.json ? `${JSON.stringify(plan, null, 2)}\n` : formatPlanSummary(plan, { pageMapping: config.pageMapping }),
  );
  return 0;
}
