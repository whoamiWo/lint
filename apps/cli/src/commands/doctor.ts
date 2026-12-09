import { inspectRecovery } from '@lintwiki/core/recovery/inspect';
import { listJournalFiles, markCompleted, markFailed, markRecovered } from '@lintwiki/core/recovery/journal';
import { repairIndex } from '@lintwiki/core/recovery/repair-index';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import { loadConfigFromWorkspace } from './preview.js';
import { openWorkspace } from '@lintwiki/server/workspace';
import { resolve } from 'node:path';

export interface DoctorOptions {
  cwd: string;
  runId?: string;
  recover?: boolean;
  markCompleted?: boolean;
  json?: boolean;
  out: (text: string) => void;
}

/**
 * doctor 默认只读；--recover 只在"所有文件都是 afterHash"时重建索引并重跑 Lint。
 * 任何情况下都不覆盖 Markdown。
 */
export async function runDoctorCommand(options: DoctorOptions): Promise<number> {
  const workspace = await openWorkspace(options.cwd);
  try {
    if (options.recover && options.markCompleted) {
      options.out('recover 与 mark-completed 不能同时使用。\n');
      return 2;
    }
    const config = await loadConfigFromWorkspace(options.cwd);

    if ((options.recover || options.markCompleted) && !options.runId) {
      options.out('recover / mark-completed 必须指定 --run <id>。\n');
      return 2;
    }

    if (!options.runId) {
      // 不带 --run 时列出所有未收口的记录，不能再无条件说「没有发现」。
      const journals = await listJournalFiles(options.cwd);
      const pending = journals.filter(
        (journal) => journal.status === 'writing' || journal.status === 'indexed' || journal.status === 'failed_recoverable',
      );
      if (options.json) {
        options.out(`${JSON.stringify({ pending }, null, 2)}\n`);
        return 0;
      }
      if (pending.length === 0) {
        options.out('没有发现待恢复记录。\n');
        return 0;
      }
      options.out('发现以下未收口的运行记录：\n');
      for (const journal of pending) {
        options.out(`- ${journal.runId}: ${journal.status}（${journal.startedAt}，${journal.files.length} 个文件）\n`);
      }
      options.out('用 lintwiki doctor --run <id> 查看详情。\n');
      // 列举是诊断输出，保持退出码 0；需要按结果门禁时看 --json。
      return 0;
    }

    let report = await inspectRecovery(options.cwd, {
      runId: options.runId,
      wikiDir: resolve(options.cwd, config.wiki),
    });
    // 只有用户在工作区锁内显式要求恢复时，才接管进程遗留的进行中 journal。
    // 只读 inspect 和普通诊断仍拒绝自动操作，避免与正在运行的 apply 竞争。
    if (options.recover && report.status === 'failed_unsafe' &&
        report.blockers.some((blocker) => blocker.includes('仍处于进行中状态'))) {
      await markFailed(options.cwd, options.runId, 'doctor --recover 接管进程退出后遗留的运行。');
      report = await inspectRecovery(options.cwd, {
        runId: options.runId,
        wikiDir: resolve(options.cwd, config.wiki),
      });
    }

    if (options.json && !options.recover && !options.markCompleted) {
      options.out(`${JSON.stringify(report, null, 2)}\n`);
      return report.status === 'failed_unsafe' ? 1 : 0;
    }

    if (!options.recover && !options.markCompleted) {
      options.out(`${report.runId}: ${report.status}\n`);
      for (const file of report.files) {
        options.out(`- ${file.path}: ${file.state}（${file.action}）\n`);
      }
      for (const blocker of report.blockers) options.out(`  阻塞：${blocker}\n`);
      return report.status === 'failed_unsafe' ? 1 : 0;
    }

    if (options.markCompleted) {
      // 标记完成只改 journal，不该被「可自动恢复」门禁挡住：
      // not_applied / failed_unsafe 恰恰是用户最需要人工收口的场景。
      if (report.status === 'completed') {
        if (options.json) {
          options.out(`${JSON.stringify({ status: 'completed', runId: report.runId, markdownModified: false }, null, 2)}\n`);
          return 0;
        }
        options.out('该记录已经是完成状态。\n');
        return 0;
      }
      await markCompleted(options.cwd, report.runId);
      if (options.json) {
        options.out(`${JSON.stringify({ status: 'completed', runId: report.runId, markdownModified: false }, null, 2)}\n`);
        return 0;
      }
      options.out(`已标记完成：${report.runId}（未修改任何文件）\n`);
      return 0;
    }

    if (report.status === 'completed') {
      if (options.json) {
        options.out(`${JSON.stringify({ status: 'completed', runId: report.runId, markdownModified: false }, null, 2)}\n`);
        return 0;
      }
      options.out('该记录已经是完成状态，无需恢复。\n');
      return 0;
    }
    if (report.status !== 'recoverable' && report.status !== 'not_applied') {
      options.out(`无法自动恢复：${report.status}\n`);
      for (const blocker of report.blockers) options.out(`- ${blocker}\n`);
      options.out('未修改任何文件。\n');
      return 2;
    }

    // 安全恢复：先把写写中断留下的临时文件清掉，再依据磁盘 Markdown 重建派生索引，最后重跑 L0。
    const { cleanupTempFiles } = await import('@lintwiki/core/recovery/temp-files');
    const removedTempFiles = await cleanupTempFiles(
      options.cwd, resolve(options.cwd, config.wiki), report.files.map((file) => file.path),
    );
    const repaired = await repairIndex({ config, store: workspace.store, baseDir: options.cwd });
    const lint = await runLintSuite({ config, store: workspace.store, baseDir: options.cwd });
    if (report.planId && ['planned', 'applying'].includes((await workspace.store.getPlan(report.planId))?.status ?? '')) {
      await workspace.store.updatePlanStatus(report.planId, report.status === 'not_applied' ? 'planned' : 'applied');
    }
    await markRecovered(options.cwd, report.runId);

    if (options.json) {
      options.out(`${JSON.stringify({
        status: 'recovered', runId: report.runId, markdownModified: false,
        sources: repaired.sources, deletedSources: repaired.deletedSources,
        pages: repaired.pages, blocks: repaired.blocks, removedTempFiles,
        checkedPages: lint.checkedPages, created: lint.created,
      }, null, 2)}\n`);
      return 0;
    }
    options.out(
      `恢复完成：${report.runId}\n` +
        `- 来源索引 ${repaired.sources} 条（清理 ${repaired.deletedSources} 条）\n` +
        `- 页面索引 ${repaired.pages} 个，区块索引 ${repaired.blocks} 个\n` +
        (removedTempFiles > 0 ? `- 清理中断残留的临时文件 ${removedTempFiles} 个\n` : '') +
        `- 重新检查 ${lint.checkedPages} 个页面，新增问题 ${lint.created} 条\n` +
        'Markdown 未被修改。\n',
    );
    return 0;
  } finally {
    await workspace.close();
  }
}
