import type { createApi, PageSummary } from './api';

type Api = ReturnType<typeof createApi>;

export function overviewNotice(sectionErrors: readonly string[], operationNotice: string | null): string | null {
  const section = sectionErrors.length > 0
    ? `以下内容暂时无法加载：${sectionErrors.join('、')}。请稍后刷新，或运行 doctor 检查索引。`
    : null;
  return [operationNotice, section].filter((part): part is string => part !== null).join('\n') || null;
}

export interface OverviewBundle {
  status: Record<string, unknown>;
  needsInit: boolean;
  issues: Array<Record<string, unknown>>;
  claims: unknown[];
  conflicts: unknown[];
  recovery: Array<Record<string, unknown>>;
  pages: PageSummary[];
  /** 拉取失败的区块（中文标签）；首页据此提示「只有这几块暂时不可用」。 */
  sectionErrors: string[];
}

/**
 * 拉取界面首页数据。
 *
 * 两条硬约束：
 * 1) 工作区未初始化时，issues/claims/conflicts 会被服务器拒绝（CONFIG_INVALID），
 *    此时必须只拉 status 并直接返回，否则 status 也丢——用户看到的不再是初始化向导，
 *    而是「配置有误」。
 * 2) 已初始化时各区块互不牵连（allSettled）：索引损坏只让「候选结论」空缺，
 *    不能让整个首页变成一行红字，连页面列表都一起消失。
 */
export async function loadOverview(api: Api): Promise<OverviewBundle> {
  const status = await api.status();
  if (status.needsInit === true) {
    return { status, needsInit: true, issues: [], claims: [], conflicts: [], recovery: [], pages: [], sectionErrors: [] };
  }
  const [issues, recovery, claims, conflicts, pages] = await Promise.allSettled([
    api.issues(),
    api.recovery(),
    api.claims(),
    api.conflicts(),
    api.pages(),
  ]);
  const sectionErrors: string[] = [];
  const pick = <T>(result: PromiseSettledResult<T>, label: string, fallback: T): T => {
    if (result.status === 'fulfilled') return result.value;
    sectionErrors.push(label);
    return fallback;
  };
  return {
    status,
    needsInit: false,
    issues: pick(issues, '问题列表', { issues: [] }).issues,
    recovery: pick(recovery, '运行记录', { reports: [] }).reports,
    claims: pick(claims, '候选结论', [] as unknown[]),
    conflicts: pick(conflicts, '矛盾结论', { conflicts: [] }).conflicts,
    pages: pick(pages, '页面列表', { pages: [] as PageSummary[] }).pages,
    sectionErrors,
  };
}
