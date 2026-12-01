export interface PageLinkView {
  kind: string;
  target: string;
  line: number;
}

export interface GroupedLinks {
  internal: PageLinkView[];
  external: PageLinkView[];
  /** 页内跳转数量：不在详情里单独占一块，只作为计数展示。 */
  anchors: number;
}

/**
 * 分组页面链接。
 * /api/pages/<key> 一直返回 links，但页面详情从不渲染，
 * 用户看不到这页链向哪些页面 —— 而互链正是 Wiki 的核心价值。
 */
export function groupLinks(links: readonly PageLinkView[]): GroupedLinks {
  const internal: PageLinkView[] = [];
  const external: PageLinkView[] = [];
  let anchors = 0;
  for (const link of links) {
    if (link.kind === 'external') external.push(link);
    else if (link.kind === 'anchor') anchors += 1;
    else internal.push(link);
  }
  return { internal, external, anchors };
}

export interface TotalsView {
  sources?: number;
  pages?: number;
  issues?: number;
  muted?: number;
  resolved?: number;
}

/** 状态栏的规模摘要；没有任何数字时返回 undefined，不占位。 */
export function summarizeTotals(totals: TotalsView | undefined): string | undefined {
  if (!totals) return undefined;
  const parts: string[] = [];
  if (typeof totals.sources === 'number') parts.push(`${totals.sources} 个来源`);
  if (typeof totals.pages === 'number') parts.push(`${totals.pages} 个页面`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}
