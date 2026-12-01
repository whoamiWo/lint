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
