export type BlockVerdict =
  | 'write'
  | 'noop'
  | 'conflict'
  | 'unknown_baseline'
  | 'missing'
  | 'malformed';

export interface ClassifyInput {
  /** 上次被用户接受的区块内容；从未写入过则为 undefined。 */
  baseline: string | undefined;
  /** 页面当前磁盘内容；页面不存在或区块缺失为 null。 */
  current: string | null;
  /** 本次将要写入的内容。 */
  next: string;
  /** 页面级结构错误（标记缺失/重复/错序）。 */
  malformed?: boolean;
}

/**
 * 三向判定，决定性：相同输入必得相同结论。
 * 原则：任何"用户在区块内改过"的迹象都不覆盖，交给 S3 生成 LintIssue。
 */
export function classifyBlock(input: ClassifyInput): BlockVerdict {
  if (input.malformed) return 'malformed';
  if (input.current === null) return 'missing';
  if (input.current === input.next) return 'noop';
  if (input.baseline === undefined) return 'unknown_baseline';
  if (input.current === input.baseline) return 'write';
  return 'conflict';
}
