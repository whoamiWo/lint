import type { createApi } from './api';

type Api = ReturnType<typeof createApi>;

export interface OverviewBundle {
  status: Record<string, unknown>;
  needsInit: boolean;
  issues: Array<Record<string, unknown>>;
  claims: unknown[];
  conflicts: unknown[];
  recovery: Array<Record<string, unknown>>;
}

/**
 * 拉取界面首页数据。
 * 工作区未初始化时，issues/claims/conflicts 会被服务器拒绝（CONFIG_INVALID）。
 * 此时必须只拉 status 并直接返回，否则并行请求整批失败，
 * status 也丢——用户看到的不再是初始化向导，而是「配置有误」。
 */
export async function loadOverview(api: Api): Promise<OverviewBundle> {
  const status = await api.status();
  if (status.needsInit === true) {
    return { status, needsInit: true, issues: [], claims: [], conflicts: [], recovery: [] };
  }
  const [issues, recovery, claims, conflicts] = await Promise.all([
    api.issues(),
    api.recovery(),
    api.claims(),
    api.conflicts(),
  ]);
  return {
    status,
    needsInit: false,
    issues: issues.issues,
    recovery: recovery.reports,
    claims,
    conflicts: conflicts.conflicts,
  };
}
