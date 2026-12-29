export interface RunView {
  id: string;
  mode: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  summary: Record<string, unknown>;
}

const MODE_LABEL: Record<string, string> = {
  apply: '应用了变更',
  scan: '扫描了来源',
  plan: '预览了变更',
};

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / 月日。 */
export function describeAgo(iso: string, now: Date): string {
  const started = new Date(iso);
  if (Number.isNaN(started.getTime())) return '时间未知';
  const diffMs = now.getTime() - started.getTime();
  if (diffMs < 60_000) return '刚刚';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const sameYear = started.getFullYear() === now.getFullYear();
  const date = `${started.getMonth() + 1} 月 ${started.getDate()} 日`;
  return sameYear ? date : `${started.getFullYear()} 年 ${date}`;
}

function countOf(summary: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = summary[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

/**
 * 最近一次运行的描述。
 *
 * /api/status 一直在返回 recentRuns，但界面从不显示：
 * 用户无法知道「上次应用是什么时候、成了没有」，出了问题也无从对应到具体一次运行。
 */
export function describeLastRun(runs: readonly RunView[] | undefined, now: Date): string | undefined {
  if (!runs || runs.length === 0) return undefined;
  const latest = [...runs].sort((left, right) => right.startedAt.localeCompare(left.startedAt))[0];
  if (!latest) return undefined;

  const ago = describeAgo(latest.startedAt, now);
  if (latest.status === 'failed') return `上次操作失败（${ago}）`;
  if (latest.status === 'running') return `正在执行中（开始于${ago}）`;

  const action = MODE_LABEL[latest.mode] ?? '运行了一次操作';
  if (latest.mode === 'apply') {
    const written = countOf(latest.summary, ['writtenFiles']);
    return written === undefined ? `${ago}${action}` : `${ago}${action}，写入 ${written} 个页面`;
  }
  if (latest.mode === 'scan') {
    const scanned = countOf(latest.summary, ['scanned']);
    return scanned === undefined ? `${ago}${action}` : `${ago}${action}，共 ${scanned} 个文件`;
  }
  return `${ago}${action}`;
}

/** 一次运行涉及的页面 pageKey 列表（从写入/回退文件名推导，去掉 .md）。 */
export function runPageKeys(run: RunView): string[] {
  const files = Array.isArray(run.summary?.files) ? run.summary.files : [];
  return [...new Set(files
    .filter((file): file is string => typeof file === 'string' && file.endsWith('.md'))
    .map((file) => file.slice(0, -'.md'.length)))];
}

export interface TimelineEntry {
  id: string;
  action: string;
  outcome: string;
  ago: string;
  failed: boolean;
  pages: string[];
}

/** 把运行记录转成「最近操作」时间线条目：中文动作 + 结果 + 相对时间 + 可打开页面。 */
export function runTimelineEntries(runs: readonly RunView[] | undefined, now: Date, limit = 6): TimelineEntry[] {
  if (!runs) return [];
  return [...runs]
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .slice(0, limit)
    .map((run) => {
      const ago = describeAgo(run.startedAt, now);
      const action = run.summary?.kind === 'undo' ? '撤销上次应用' : (MODE_LABEL[run.mode] ?? '运行操作').replace(/了/, '');
      const failed = run.status === 'failed';
      const written = countOf(run.summary, ['writtenFiles', 'undoneFiles']);
      const outcome = failed
        ? '失败'
        : run.status === 'running'
          ? '进行中'
          : written !== undefined && run.mode === 'apply'
            ? `涉及 ${written} 个页面`
            : '已完成';
      return { id: run.id, action, outcome, ago, failed, pages: runPageKeys(run) };
    });
}
