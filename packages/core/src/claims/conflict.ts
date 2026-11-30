import { createHash } from 'node:crypto';
import type { Claim, ClaimConflict } from './types.js';

export function detectConflicts(claims: readonly Claim[]): ClaimConflict[] {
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
      conflictKey: createHash('sha256').update(`${key}\0${[...objects].sort().join('\0')}`).digest('hex'),
      subject,
      predicate,
      claims: group,
      reason: '同一主题和关系出现互不相同的结论，需人工裁决。',
    });
  }
  return conflicts;
}
