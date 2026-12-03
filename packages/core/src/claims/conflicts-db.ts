import { createHash } from 'node:crypto';
import type { ClaimRecord } from '../ports/store.js';

export interface StoredConflictClaim {
  claimKey: string;
  text: string;
  sourcePath: string;
  startLine: number;
  endLine: number;
  provider: string;
  object: string;
}

export interface StoredConflict {
  conflictKey: string;
  pageKey: string;
  subject: string;
  predicate: string;
  reason: string;
  claims: StoredConflictClaim[];
}

/**
 * 冲突指纹须稳定，才能让 Lint 抑制与自动 resolve 生效。
 * 只依赖分组的语义身份（pageKey + subject + predicate），不依赖参与方数量。
 */
export function conflictKeyOf(input: { pageKey: string; subject: string; predicate: string }): string {
  return createHash('sha256')
    .update(`${input.pageKey}\0${input.subject}\0${input.predicate}`)
    .digest('hex');
}

/**
 * 从已落库的 Claim 计算冲突组。
 * 已驳回的 Claim 必须由调用方排除（rejectedKeys），
 * 这样"驳回负方"会让冲突自然消失，而不是靠额外状态机。
 */
export function computeStoredConflicts(
  claims: readonly ClaimRecord[],
  options: { rejectedKeys?: ReadonlySet<string> } = {},
): StoredConflict[] {
  const rejected = options.rejectedKeys ?? new Set<string>();
  const groups = new Map<string, { pageKey: string; subject: string; predicate: string; claims: ClaimRecord[] }>();

  for (const claim of claims) {
    if (rejected.has(claim.claimKey)) continue;
    // 恢复出来的旧行或页面条目没有结构化三元组，不参与冲突分组。
    if (claim.subject.trim().length === 0 || claim.predicate.trim().length === 0) continue;
    const key = `${claim.pageKey}\0${claim.subject}\0${claim.predicate}`;
    const group = groups.get(key) ?? {
      pageKey: claim.pageKey,
      subject: claim.subject,
      predicate: claim.predicate,
      claims: [],
    };
    group.claims.push(claim);
    groups.set(key, group);
  }

  const conflicts: StoredConflict[] = [];
  for (const group of groups.values()) {
    const objects = new Set(group.claims.map((claim) => claim.object.trim().toLowerCase()));
    if (objects.size < 2) continue;
    conflicts.push({
      conflictKey: conflictKeyOf(group),
      pageKey: group.pageKey,
      subject: group.subject,
      predicate: group.predicate,
      reason: '同一主题和关系出现互不相同的结论，需人工裁决。',
      claims: Object.values(group.claims.reduce<Record<string, ClaimRecord>>((unique, claim) => {
        const key = claim.object.trim().toLowerCase();
        const previous = unique[key];
        if (!previous || claim.startLine < previous.startLine ||
          (claim.startLine === previous.startLine && claim.claimKey < previous.claimKey)) unique[key] = claim;
        return unique;
      }, {}))
        .sort((a, b) => (a.startLine - b.startLine) || a.claimKey.localeCompare(b.claimKey))
        .map((claim) => ({
          claimKey: claim.claimKey,
          text: claim.text,
          sourcePath: claim.sourcePath,
          startLine: claim.startLine,
          endLine: claim.endLine,
          provider: claim.provider,
          object: claim.object,
        })),
    });
  }

  return conflicts.sort((a, b) => a.conflictKey.localeCompare(b.conflictKey));
}
