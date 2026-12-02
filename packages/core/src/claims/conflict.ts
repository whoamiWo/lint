import { conflictKeyOf } from './conflicts-db.js';
import type { Claim, ClaimConflict } from './types.js';

/**
 * 从一次抽取的结果中找冲突（同一页内，subject+predicate 相同但 object 不同）。
 * conflictKey 与落库后的 conflicts-db / Lint 冲突问题使用同一套算法
 * （conflictKeyOf(pageKey + subject + predicate)）——否则 CLI --json 输出的 key
 * 交给 `claims conflicts resolve` 会永远「找不到」。
 * 需要传 pageKey；缺失（纯本地演示）时用空串，仅保证同一调用内一致。
 */
export function detectConflicts(claims: readonly Claim[], options: { pageKey?: string } = {}): ClaimConflict[] {
  const pageKey = options.pageKey ?? '';
  const groups = new Map<string, Claim[]>();
  for (const claim of claims) {
    const key = `${claim.subject}\0${claim.predicate}`;
    const group = groups.get(key) ?? [];
    group.push(claim);
    groups.set(key, group);
  }
  const conflicts: ClaimConflict[] = [];
  for (const [key, group] of groups) {
    const objects = new Set(group.map((claim) => claim.object.trim().toLowerCase()));
    if (objects.size < 2) continue;
    const [subject, predicate] = key.split('\0');
    if (!subject || !predicate) continue;
    conflicts.push({
      conflictKey: conflictKeyOf({ pageKey, subject, predicate }),
      subject,
      predicate,
      claims: group,
      reason: '同一主题和关系出现互不相同的结论，需人工裁决。',
    });
  }
  return conflicts;
}
