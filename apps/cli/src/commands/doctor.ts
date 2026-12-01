import { inspectRecovery } from '@lintwiki/core/recovery/inspect';
import { markRecovered } from '@lintwiki/core/recovery/journal';
import { repairIndex } from '@lintwiki/core/recovery/repair-index';
import { runLintSuite } from '@lintwiki/core/lint/run-suite';
import { loadConfigFromWorkspace } from './preview.js';
import { openWorkspace } from '@lintwiki/server/workspace';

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
    const config = await loadConfigFromWorkspace(options.cwd);

    if ((options.recover || options.markCompleted) && !options.runId) {
      options.out('recover / mark-completed 必须指定 --run <id>。\n');
      return 2;
    }

    if (!options.runId) {
      options.out('没有发现待恢复记录。\n');
      return 0;
    }

    const report = await inspectRecovery(options.cwd, { runId: options.runId });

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

    if (report.status === 'completed') {
      options.out('该记录已经是完成状态，无需恢复。\n');
      return 0;
    }
    if (report.status !== 'recoverable') {
      options.out(`无法自动恢复：${report.status}\n`);
      for (const blocker of report.blockers) options.out(`- ${blocker}\n`);
      options.out('未修改任何文件。\n');
      return 2;
    }

    if (options.markCompleted) {
      await markRecovered(options.cwd, report.runId);
      options.out(`已收口记录：${report.runId}（未修改 Markdown）\n`);
      return 0;
    }

    // 安全恢复：先把写写中断留下的临时文件清掉，再依据磁盘 Markdown 重建派生索引，最后重跑 L0。
    const { cleanupTempFiles } = await import('@lintwiki/core/recovery/temp-files');
    const removedTempFiles = await cleanupTempFiles(options.cwd);
    const repaired = await repairIndex({ config, store: workspace.store, baseDir: options.cwd });
    const lint = await runLintSuite({ config, store: workspace.store, baseDir: options.cwd });
    await markRecovered(options.cwd, report.runId);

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
